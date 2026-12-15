// Public, anonymous, read-only S3 access from the browser (ListObjectsV2 + plain GET of objects).
// Works with AWS and S3-compatible servers (MinIO, Ceph, Wasabi, R2 public buckets...). No signing and
// no custom request headers, so every request is a CORS "simple" one (no preflight). Plain TS, no
// DOM dependencies beyond `fetch`, so it also runs in node tests and in a worker.

export type S3Style = 'virtual' | 'path';

/** Where a bucket lives. `endpoint` is an origin (https; http only for loopback). For `virtual`
 *  style the bucket is already in the host (`https://bucket.s3.amazonaws.com`), for `path` style it
 *  goes first in the path (`https://s3.us-west-2.amazonaws.com/bucket/...`). */
export interface S3Location {
  endpoint: string;
  bucket: string;
  /** folder to list, `''` or ending in `/` */
  prefix: string;
  style: S3Style;
}

export interface S3Folder {
  name: string;
  /** full prefix, ending in `/` */
  prefix: string;
}
export interface S3File {
  name: string;
  key: string;
  size: number;
  /** ISO timestamp as S3 sends it, `''` if absent */
  modified: string;
}

/** `cors`: the browser refused (no response at all), most likely the bucket's CORS rules;
 *  `denied`: 401/403, listing not allowed (objects may still be public);
 *  `not-found`: 404 / NoSuchBucket; `network`: offline or host unreachable; `other`: anything else. */
export type S3ErrorKind = 'cors' | 'not-found' | 'denied' | 'network' | 'other';
export interface S3Error {
  kind: S3ErrorKind;
  /** terse, in the app's wording style, ready to show */
  message: string;
  /** S3's `<Code>`, e.g. `AccessDenied` */
  code?: string;
  /** S3's `<Message>` */
  detail?: string;
  status?: number;
}

export interface S3Page {
  folders: S3Folder[];
  files: S3File[];
  /** continuation token for the next page, null at the end */
  next: string | null;
}
/** `loc` is the location that answered: it differs from the one passed in after a region redirect,
 *  so keep using it (next pages, `objectUrl`). */
export type S3ListResult = ({ ok: true; loc: S3Location } & S3Page) | { ok: false; error: S3Error };

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const AWS_HOST = /(^|\.)amazonaws\.com(\.cn)?$/i;
const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;
const NOT_S3 = 'Not an S3 location · use s3://bucket/prefix or add the endpoint';

function endpointOrigin(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol === 'http:' ? !LOOPBACK.test(u.hostname) : u.protocol !== 'https:') return null;
  return u.origin;
}

function cleanPrefix(path: string): string {
  let p = path;
  try {
    p = decodeURIComponent(path);
  } catch {
    // keep as typed
  }
  p = p.replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  return p && !p.endsWith('/') ? p + '/' : p;
}

/** The part of an AWS host before `.amazonaws.com`, split into the labels around the `s3` one:
 *  `{ before: 'bucket', region: 'us-west-2' }`; before is '' for path-style hosts. */
function awsHostParts(host: string): { before: string; region: string | null } | null {
  const m = /^(?:(.*?)\.)?(s3(?:[.-][a-z0-9-]+)*)\.amazonaws\.com(?:\.cn)?$/i.exec(host);
  if (!m) return null;
  const labels = m[2].toLowerCase().split(/[.-]/).filter((l) => l !== 's3' && l !== 'dualstack' && l !== 'accelerate' && l !== 'fips');
  return { before: m[1] ?? '', region: labels.join('-') || null };
}

function bucketOk(b: string, aws: boolean): boolean {
  return aws ? /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(b) : /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(b);
}

function mk(endpoint: string, bucket: string, prefix: string, style: S3Style): S3Location | string {
  const aws = AWS_HOST.test(new URL(endpoint).hostname);
  if (!bucketOk(bucket, aws)) return `Not a bucket name · ${bucket}`;
  return { endpoint, bucket, prefix: cleanPrefix(prefix), style };
}

/** Accepts `s3://bucket/prefix`, AWS virtual-host and path-style URLs, a bare `bucket/prefix`, and
 *  S3-compatible servers given an `endpoint` (then `input` is `bucket[/prefix]`, `s3://bucket/...`,
 *  or a URL on that endpoint). Returns the location or a terse error. AWS buckets with a dot in the
 *  name go path-style (a dotted name breaks the wildcard TLS certificate of virtual-host URLs). */
export function parseBucket(input: string, endpoint?: string): S3Location | string {
  const s = input.trim();
  if (!s) return NOT_S3;
  let ep: string | null = null;
  if (endpoint?.trim()) {
    ep = endpointOrigin(endpoint);
    if (!ep) return 'Bad endpoint · use https://host';
  }
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s)?.[1].toLowerCase();

  // s3://bucket/prefix and bare bucket/prefix
  if (scheme === 's3' || !scheme) {
    const rest = scheme ? s.slice(5) : s;
    const slash = rest.indexOf('/');
    const bucket = slash < 0 ? rest : rest.slice(0, slash);
    const prefix = slash < 0 ? '' : rest.slice(slash + 1);
    if (!bucket) return NOT_S3;
    if (ep) return mk(ep, bucket, prefix, 'path');
    if (!scheme && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) return NOT_S3;
    return bucket.includes('.')
      ? mk('https://s3.amazonaws.com', bucket, prefix, 'path')
      : mk(`https://${bucket}.s3.amazonaws.com`, bucket, prefix, 'virtual');
  }

  if (scheme !== 'https' && scheme !== 'http') return NOT_S3;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return NOT_S3;
  }
  const origin = endpointOrigin(u.origin);
  if (!origin) return 'Not https';
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  if (AWS_HOST.test(host)) {
    const parts = awsHostParts(host);
    if (!parts) return NOT_S3;
    if (parts.before) return mk(origin, parts.before, path, 'virtual'); // bucket.s3.region.amazonaws.com
    const segs = path.replace(/^\/+/, '').split('/');
    const bucket = segs.shift() ?? '';
    if (!bucket) return 'No bucket in the URL';
    return mk(origin, decodeURIComponent(bucket), segs.join('/'), 'path'); // s3.region.amazonaws.com/bucket
  }

  if (!ep) {
    // any other https host without an endpoint: path-style (https://host/bucket/prefix, as MinIO, Ceph, Garage serve)
    const segs = path.replace(/^\/+/, '').split('/');
    const bucket = segs.shift() ?? '';
    if (!bucket) return 'No bucket in the URL · use https://host/bucket or add the endpoint';
    return mk(origin, decodeURIComponent(bucket), segs.join('/'), 'path');
  }
  const epHost = new URL(ep).hostname.toLowerCase();
  if (host === epHost && u.origin === ep) {
    const segs = path.replace(/^\/+/, '').split('/');
    const bucket = segs.shift() ?? '';
    if (!bucket) return 'No bucket in the URL';
    return mk(ep, decodeURIComponent(bucket), segs.join('/'), 'path');
  }
  if (host.endsWith('.' + epHost)) return mk(u.origin, host.slice(0, -epHost.length - 1), path, 'virtual');
  return "URL isn't on the endpoint";
}

function listUrl(loc: S3Location, token?: string): string {
  const q =
    `list-type=2&delimiter=%2F&encoding-type=url&max-keys=1000&prefix=${encodeURIComponent(loc.prefix)}` +
    (token ? `&continuation-token=${encodeURIComponent(token)}` : '');
  return loc.style === 'path' ? `${loc.endpoint}/${encodeURIComponent(loc.bucket)}?${q}` : `${loc.endpoint}/?${q}`;
}

/** The https URL to GET one object (each key segment encoded). Feeds the app's URL open path. */
export function objectUrl(loc: S3Location, key: string): string {
  const path = key.split('/').map(encodeURIComponent).join('/');
  return loc.style === 'path' ? `${loc.endpoint}/${encodeURIComponent(loc.bucket)}/${path}` : `${loc.endpoint}/${path}`;
}

/** What the app can open: `.h5ad`, a 10x `.h5`/`.hdf5`, a `.zarr` folder; null for anything else.
 *  Folders are told apart because `x.zarr` is a folder in S3 terms (a trailing `/` is ignored). */
export function formatOf(name: string, kind: 'file' | 'folder' = 'file'): 'h5ad' | '10x-h5' | 'zarr' | null {
  const n = name.replace(/\/+$/, '').toLowerCase();
  if (kind === 'folder') return n.endsWith('.zarr') ? 'zarr' : null;
  if (n.endsWith('.h5ad')) return 'h5ad';
  if (n.endsWith('.h5') || n.endsWith('.hdf5')) return '10x-h5';
  return null;
}

// --- XML (tolerant tag extraction: no DOMParser) ---

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unxml(s: string): string {
  const t = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, c: string) => c.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
function tagText(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  if (m) return unxml(m[1]);
  return new RegExp(`<${name}\\s*/>`).test(xml) ? '' : null;
}
function tagBlocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]);
}
/** Keys with `encoding-type=url`: `+` is a space, `%2B` a plus. */
function unurl(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}

/** Parses a ListObjectsV2 response. Keys and prefixes are url-decoded when the response says
 *  `<EncodingType>url</EncodingType>` (servers that ignore the request leave them as they are).
 *  Null if `xml` isn't a listing. Exported for tests. */
export function parseListing(xml: string, prefix: string): S3Page | null {
  if (!/<ListBucketResult[\s>]/.test(xml)) return null;
  const dec = tagText(xml, 'EncodingType')?.toLowerCase() === 'url' ? unurl : (s: string) => s;
  const folders: S3Folder[] = [];
  for (const b of tagBlocks(xml, 'CommonPrefixes')) {
    const p = dec(tagText(b, 'Prefix') ?? '');
    if (!p) continue;
    const name = p.slice(prefix.length).replace(/\/+$/, '');
    if (name) folders.push({ name, prefix: p });
  }
  const files: S3File[] = [];
  for (const b of tagBlocks(xml, 'Contents')) {
    const key = dec(tagText(b, 'Key') ?? '');
    if (!key || key.endsWith('/')) continue; // folder placeholder objects
    const size = Number(tagText(b, 'Size'));
    files.push({
      name: key.slice(key.startsWith(prefix) ? prefix.length : key.lastIndexOf('/') + 1),
      key,
      size: Number.isFinite(size) ? size : 0,
      modified: tagText(b, 'LastModified') ?? '',
    });
  }
  const rest = xml.replace(/<(Contents|CommonPrefixes)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g, '');
  const truncated = tagText(rest, 'IsTruncated')?.trim().toLowerCase() === 'true';
  const token = tagText(rest, 'NextContinuationToken');
  return { folders, files, next: truncated && token ? token : null };
}

interface S3ErrorXml {
  code?: string;
  message?: string;
  region?: string;
  endpoint?: string;
}
function parseErrorXml(xml: string): S3ErrorXml | null {
  if (!/<Error[\s>]/.test(xml)) return null;
  return {
    code: tagText(xml, 'Code') ?? undefined,
    message: tagText(xml, 'Message') ?? undefined,
    region: tagText(xml, 'Region') ?? undefined,
    endpoint: tagText(xml, 'Endpoint') ?? undefined,
  };
}

function regionOfHost(host: string): string | null {
  return awsHostParts(host.toLowerCase())?.region ?? null;
}

/** The region S3 says the bucket is in, from `x-amz-bucket-region`, the error's `<Region>`, or the
 *  `<Endpoint>`/`Location` it redirects to. */
function redirectRegion(res: Response, err: S3ErrorXml | null): string | null {
  const h = res.headers.get('x-amz-bucket-region');
  if (h) return h.trim();
  if (err?.region) return err.region;
  for (const hostish of [err?.endpoint, res.headers.get('location')]) {
    if (!hostish) continue;
    try {
      const r = regionOfHost(new URL(/^https?:\/\//i.test(hostish) ? hostish : 'https://' + hostish).hostname);
      if (r) return r;
    } catch {
      // not a URL
    }
  }
  return null;
}

function inRegion(loc: S3Location, region: string): S3Location | null {
  const host = new URL(loc.endpoint).hostname;
  const tld = /amazonaws\.com(?:\.cn)?$/i.exec(host)?.[0];
  if (!tld) return null;
  const endpoint = loc.style === 'virtual' ? `https://${loc.bucket}.s3.${region}.${tld}` : `https://s3.${region}.${tld}`;
  return endpoint === loc.endpoint ? null : { ...loc, endpoint };
}

const REDIRECT_CODES = new Set(['PermanentRedirect', 'TemporaryRedirect', 'AuthorizationHeaderMalformed', 'IllegalLocationConstraintException']);

function classify(status: number, err: S3ErrorXml | null): S3Error {
  const code = err?.code;
  const detail = err?.message;
  const base = { code, detail, status };
  if (code === 'NoSuchBucket' || (status === 404 && code !== 'NoSuchKey')) {
    return { kind: 'not-found', message: code ? 'Bucket not found' : 'Not found · check the endpoint', ...base };
  }
  if (status === 401 || status === 403) return { kind: 'denied', message: "Can't list · listing not allowed", ...base };
  return { kind: 'other', message: code ? `S3 error · ${code}${detail ? ': ' + detail : ''}` : `HTTP ${status}`, ...base };
}

/** A fetch that threw: in a browser a TypeError with no response is almost always CORS; node's
 *  fetch tells the cause, which separates unreachable hosts. */
export function classifyThrown(e: unknown): S3Error {
  const cause = (e as { cause?: { code?: string } } | null)?.cause?.code;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline || (cause && /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)$/.test(cause))) {
    return { kind: 'network', message: "Can't reach the server · check the endpoint" };
  }
  if (e instanceof TypeError) return { kind: 'cors', message: "Can't list · bucket doesn't allow this site" };
  return { kind: 'other', message: `Request failed · ${e instanceof Error ? e.message : String(e)}` };
}

/** One page (up to 1000 entries) of a folder: sub-folders (`delimiter=/`) and files. Retries once at
 *  the bucket's own region when AWS answers with a redirect (`PermanentRedirect`, a 301/307, or an
 *  `x-amz-bucket-region` header); the answering location comes back as `loc`. An aborted request
 *  (`signal`) rejects with the AbortError; every other failure is a typed `{ ok: false, error }`. */
export async function listFolder(
  loc: S3Location,
  opts: { token?: string; fetch?: FetchLike; signal?: AbortSignal } = {},
): Promise<S3ListResult> {
  const f: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  let cur = loc;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await f(listUrl(cur, opts.token), { credentials: 'omit', signal: opts.signal });
    } catch (e) {
      if ((e as { name?: string } | null)?.name === 'AbortError') throw e;
      return { ok: false, error: classifyThrown(e) };
    }
    const text = await res.text().catch(() => '');
    if (res.ok) {
      const page = parseListing(text, cur.prefix);
      if (page) return { ok: true, loc: cur, ...page };
      return { ok: false, error: { kind: 'other', message: 'Not an S3 listing · wrong endpoint?', status: res.status } };
    }
    const err = parseErrorXml(text);
    if (attempt === 0 && (res.status === 301 || res.status === 307 || (err?.code && REDIRECT_CODES.has(err.code)) || res.headers.get('x-amz-bucket-region'))) {
      const region = redirectRegion(res, err);
      const next = region ? inRegion(cur, region) : null;
      if (next) {
        cur = next;
        continue;
      }
    }
    return { ok: false, error: classify(res.status, err) };
  }
  return { ok: false, error: { kind: 'other', message: 'Bucket is in another region · could not follow' } };
}
