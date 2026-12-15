// S3 with credentials, client side: which bucket a URL belongs to, the fetch hook that signs requests to credentialed
// buckets (a presigned URL per request, so every read stays a CORS "simple" request and the code that fetches is
// unchanged: listings, h5ad downloads, sclab's FetchStore through pyfetch, tables), the connection test (signed list,
// then a write probe), and the redaction of anything secret from text. Pure: fetch and Web Crypto only, no DOM, so it
// runs in the page, in the worker and in node tests.
//
// Secrets stay in JS (the page's connection store, the worker's copy of it). Python only ever sees plain
// `https://endpoint/bucket/key` URLs: the hook presigns underneath, so a dataset's recorded source, History and error
// messages carry no credentials.
import { classifyThrown, objectUrl, type FetchLike, type S3Location, type S3Style } from './s3';
import { presignUrl, type Credentials } from './sigv4';

export type { Credentials } from './sigv4';

/** A credentialed bucket as the signer needs it. `endpoint` and `style` as in S3Location. */
export interface S3Auth {
  endpoint: string;
  bucket: string;
  style: S3Style;
  region: string;
  credentials: Credentials;
}

export type Access = 'rw' | 'ro';

/** How long a presigned URL stays valid. Each request is presigned when it is made, so this only has to outlast one
 *  request (a slow part upload, a long range read). */
export const PRESIGN_SECONDS = 3600;

const AWS_HOST = /(^|\.)amazonaws\.com(\.cn)?$/i;

/** The region to sign with: as typed, else the one in an AWS host (`s3.eu-west-1.amazonaws.com`), else us-east-1 (AWS's
 *  global endpoint, and what MinIO, Ceph and RustFS expect by default). */
export function signingRegion(endpoint: string, typed = ''): string {
  const t = typed.trim();
  if (t) return t;
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    const m = /(?:^|\.)s3[.-]((?:[a-z]{2}(?:-gov)?-[a-z]+-\d))\.amazonaws\.com(?:\.cn)?$/.exec(host);
    if (m) return m[1];
  } catch {
    // not a URL
  }
  return 'us-east-1';
}

const firstSeg = (u: URL): string => {
  const s = u.pathname.split('/')[1] ?? '';
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** `url` addresses an object (or a listing) of `a`'s bucket. AWS buckets match by name on any regional host (a
 *  redirect may have moved them), virtual-host (`bucket.s3.…`) or path-style (`s3.…/bucket/`); any other server by
 *  origin, and by the first path segment for path style. */
export function urlInBucket(a: Pick<S3Auth, 'endpoint' | 'bucket' | 'style'>, url: string | URL): boolean {
  let u: URL;
  let ep: URL;
  try {
    u = new URL(url);
    ep = new URL(a.endpoint);
  } catch {
    return false;
  }
  if (AWS_HOST.test(ep.hostname)) {
    const h = u.hostname.toLowerCase();
    if (!AWS_HOST.test(h) || u.protocol !== 'https:') return false;
    if (h.startsWith(`${a.bucket.toLowerCase()}.s3`)) return true;
    return /^s3[.-]/.test(h) && firstSeg(u) === a.bucket;
  }
  if (u.origin !== ep.origin) return false;
  return a.style === 'virtual' || firstSeg(u) === a.bucket;
}

/** The credentials for `url`, if it is in a credentialed bucket (the first that matches). */
export function authFor(list: readonly S3Auth[], url: string | URL): S3Auth | null {
  for (const a of list) if (urlInBucket(a, url)) return a;
  return null;
}

/** `url` presigned for `method` with `a`'s credentials. */
export function presign(a: S3Auth, url: string, method = 'GET', expiresIn = PRESIGN_SECONDS, now?: Date): Promise<string> {
  return presignUrl({ method, url, region: a.region, credentials: a.credentials, expiresIn, now });
}

const isSigned = (u: URL) => u.searchParams.has('X-Amz-Signature') || u.searchParams.has('X-Amz-Credential');

/**
 * A fetch that presigns requests to credentialed buckets (the list `auths` returns at call time) and passes every other
 * request through untouched. Installed as the page's and the worker's global fetch (installSigner), so callers keep
 * using plain object URLs. A Request input keeps its method, headers and signal; only its URL changes. A request
 * already signed (an Authorization header, or a presigned URL) is left alone.
 */
export function signingFetch(base: FetchLike | typeof fetch, auths: () => readonly S3Auth[]): typeof fetch {
  const f = base as typeof fetch;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const list = auths();
    if (!list.length) return f(input, init);
    const isReq = typeof Request !== 'undefined' && input instanceof Request;
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return f(input, init);
    }
    const a = authFor(list, u);
    if (!a || isSigned(u)) return f(input, init);
    const hdr = new Headers(init?.headers ?? (isReq ? (input as Request).headers : undefined));
    if (hdr.has('authorization')) return f(input, init);
    const method = (init?.method ?? (isReq ? (input as Request).method : 'GET')).toUpperCase();
    const signed = await presign(a, u.href, method);
    if (isReq) return f(new Request(signed, input as Request), init);
    return f(signed, init);
  };
}

/** Make `scope.fetch` sign requests to the buckets `auths` returns. Idempotent per scope. */
export function installSigner(scope: { fetch: typeof fetch }, auths: () => readonly S3Auth[]): void {
  const s = scope as { fetch: typeof fetch; __sclabSigner?: boolean };
  if (s.__sclabSigner) return;
  s.fetch = signingFetch(s.fetch.bind(scope), auths);
  s.__sclabSigner = true;
}

// ---------------------------------------------------------------- errors

/** S3's `<Code>` and `<Region>` from an error body. */
export function errorCode(xml: string): { code?: string; region?: string; message?: string } {
  const tag = (n: string) => new RegExp(`<${n}>([^<]*)</${n}>`).exec(xml)?.[1];
  return { code: tag('Code'), region: tag('Region'), message: tag('Message') };
}

/** Outcome of a connection test (S3Connect.dc.html's six result lines, plus expired credentials and a few S3 says that
 *  the mock has no line for). */
export type TestOutcome = 'rw' | 'ro' | 'badkey' | 'skew' | 'cors' | 'nobucket' | 'expired' | 'denied' | 'network' | 'other';

export const TEST_TEXT: Record<TestOutcome, string> = {
  rw: 'Can read · can write',
  ro: "Read only · can't write here",
  badkey: 'Wrong key or secret',
  skew: "Clock skew · check this computer's time",
  cors: 'No CORS access · the bucket must allow this site',
  nobucket: 'Bucket not found · check the name and endpoint',
  expired: 'Credentials expired',
  denied: "Access denied · this key can't list the bucket",
  network: "Can't reach the server · check the endpoint",
  other: 'Connection failed · check the endpoint and keys',
};

export const testKind = (o: TestOutcome): 'ok' | 'warn' | 'danger' => (o === 'rw' ? 'ok' : o === 'ro' ? 'warn' : 'danger');

/** An S3 error code (and HTTP status) as a test outcome. A presigned URL made a moment ago that S3 calls expired means
 *  this computer's clock is behind: skew (a clock ahead is RequestTimeTooSkewed). */
export function outcomeOf(status: number, code: string | undefined, message = ''): TestOutcome {
  if (code === 'AccessDenied' && /request has expired/i.test(message)) return 'skew';
  switch (code) {
    case 'SignatureDoesNotMatch':
    case 'InvalidAccessKeyId':
    case 'InvalidToken':
    case 'InvalidSecurity':
      return 'badkey';
    case 'RequestTimeTooSkewed':
      return 'skew';
    case 'ExpiredToken':
    case 'TokenRefreshRequired':
      return 'expired';
    case 'NoSuchBucket':
      return 'nobucket';
    case 'AccessDenied':
    case 'AllAccessDisabled':
      return 'denied';
  }
  if (status === 404) return 'nobucket';
  if (status === 401 || status === 403) return 'denied';
  return 'other';
}

export type TestResult =
  | { ok: true; access: Access; region: string; outcome: 'rw' | 'ro' }
  | { ok: false; outcome: Exclude<TestOutcome, 'rw' | 'ro'>; code?: string; status?: number };

const AUTO_REGION_CODES = new Set(['AuthorizationHeaderMalformed', 'AuthorizationQueryParametersError', 'PermanentRedirect', 'IllegalLocationConstraintException']);

function bucketRoot(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>): string {
  return loc.style === 'path' ? `${loc.endpoint}/${encodeURIComponent(loc.bucket)}` : loc.endpoint;
}

/**
 * Test connection: a signed ListObjectsV2 (max-keys=1) for read, then a write probe that writes nothing:
 * CreateMultipartUpload on a probe key and its AbortMultipartUpload; a server without multipart gets a tiny PutObject and
 * DeleteObject instead. AccessDenied on the probe (or a browser refusing the write: CORS without PUT/POST) is "Read
 * only". With no region typed, an AWS answer naming the bucket's region is followed once; the result has the region that
 * worked (keep it with the connection).
 */
export async function testConnection(
  loc: S3Location,
  credentials: Credentials,
  typedRegion: string,
  opts: { fetch?: FetchLike; signal?: AbortSignal; /** signing time (tests) */ now?: Date } = {},
): Promise<TestResult> {
  const f: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  let region = signingRegion(loc.endpoint, typedRegion);
  const auth = (): S3Auth => ({ endpoint: loc.endpoint, bucket: loc.bucket, style: loc.style, region, credentials });
  const send = async (url: string, method: string, body?: BodyInit): Promise<Response | TestResult> => {
    try {
      return await f(await presign(auth(), url, method, PRESIGN_SECONDS, opts.now), { method, body, credentials: 'omit', signal: opts.signal });
    } catch (e) {
      if ((e as { name?: string } | null)?.name === 'AbortError') throw e;
      const k = classifyThrown(e).kind;
      return { ok: false, outcome: k === 'network' ? 'network' : k === 'cors' ? 'cors' : 'other' };
    }
  };
  const isResult = (r: Response | TestResult): r is TestResult => !(r instanceof Response) && 'ok' in r && typeof (r as TestResult).outcome === 'string';

  // read: one key of the listing
  const listUrl = `${bucketRoot(loc)}?list-type=2&max-keys=1&prefix=${encodeURIComponent(loc.prefix)}`;
  for (let attempt = 0; ; attempt++) {
    const res = await send(listUrl, 'GET');
    if (isResult(res)) return res;
    if (res.ok) break;
    const err = errorCode(await res.text().catch(() => ''));
    const hint = err.region || res.headers.get('x-amz-bucket-region') || '';
    if (attempt === 0 && !typedRegion.trim() && hint && hint !== region && (AUTO_REGION_CODES.has(err.code ?? '') || res.status === 301)) {
      region = hint;
      continue;
    }
    const outcome = outcomeOf(res.status, err.code, err.message);
    return { ok: false, outcome: outcome === 'rw' || outcome === 'ro' ? 'other' : outcome, code: err.code, status: res.status };
  }

  // write: a multipart upload started and aborted on a probe key (nothing is stored)
  const probe = objectUrl(loc, `${loc.prefix}.sclab-write-check-${Math.random().toString(36).slice(2, 10)}`);
  const writeOutcome = async (res: Response | TestResult): Promise<TestResult | 'fallback' | 'ok'> => {
    if (isResult(res)) return res.outcome === 'cors' ? { ok: true, access: 'ro', region, outcome: 'ro' } : res;
    if (res.ok) return 'ok';
    const err = errorCode(await res.clone().text().catch(() => ''));
    if (res.status === 405 || res.status === 501 || err.code === 'NotImplemented' || err.code === 'MethodNotAllowed') return 'fallback';
    const o = outcomeOf(res.status, err.code, err.message);
    if (o === 'denied') return { ok: true, access: 'ro', region, outcome: 'ro' };
    return { ok: false, outcome: o === 'rw' || o === 'ro' ? 'other' : o, code: err.code, status: res.status };
  };
  const created = await send(`${probe}?uploads`, 'POST');
  let w = await writeOutcome(created);
  if (w === 'ok') {
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await (created as Response).text().catch(() => ''))?.[1];
    if (id) await send(`${probe}?uploadId=${encodeURIComponent(id)}`, 'DELETE');
    return { ok: true, access: 'rw', region, outcome: 'rw' };
  }
  if (w === 'fallback') {
    w = await writeOutcome(await send(probe, 'PUT', new Uint8Array(0)));
    if (w === 'ok') {
      await send(probe, 'DELETE');
      return { ok: true, access: 'rw', region, outcome: 'rw' };
    }
    if (w === 'fallback') return { ok: true, access: 'ro', region, outcome: 'ro' };
  }
  return w;
}

// ---------------------------------------------------------------- display and redaction

/** "AKIA…7Q2F" (Settings rows). */
export const maskKey = (id: string): string => (id.length > 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id);
/** "…7Q2F" (Picker recent rows, the Browse select). */
export const keySuffix = (id: string): string => (id.length > 4 ? `…${id.slice(-4)}` : id);

const PRESIGN_PARAM = /([?&](?:X-Amz-(?:Signature|Credential|Security-Token|Date|Expires|SignedHeaders|Algorithm))=)[^&\s"'<>]*/gi;

/**
 * Text without secrets: presigned query values cut (`X-Amz-Signature=…`), and each of `secrets` (secret keys, session
 * tokens) replaced. For what leaves the app as text: the bug report, logged errors.
 */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(PRESIGN_PARAM, '$1…');
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('[redacted]');
  return out;
}
