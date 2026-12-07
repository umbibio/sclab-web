// AWS Signature Version 4 for S3, client side: signs a request (Authorization header) or builds a presigned URL
// (query string). Pure: Web Crypto only (crypto.subtle), so it runs in browsers and in Node 20+; no dependencies, no
// I/O, no clock unless `now` is left out. S3 rules: path segments URI-encoded once (not double), `/` kept; query
// sorted by encoded name then value; headers lower-cased with trimmed, space-collapsed values; the payload hash is
// sent as x-amz-content-sha256 (hex of the body, or "UNSIGNED-PAYLOAD" for large streams).
//
// Checked against AWS's published S3 examples (scripts/test-s3-auth.mjs) and against scripts/fake-s3.mjs.

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** Temporary credentials (STS): sent as x-amz-security-token, and signed. */
  sessionToken?: string;
}

export interface SignRequestInput {
  method: string;
  url: string | URL;
  /** Headers the caller will send; all are signed except those a client may change on the way (see UNSIGNABLE). */
  headers?: Record<string, string>;
  /** Hashed for x-amz-content-sha256. Leave out for no body. */
  body?: Uint8Array | string;
  /** Instead of `body`: a hex SHA-256, or UNSIGNED_PAYLOAD (no need to read a large body just to sign it). */
  payloadHash?: string;
  region: string;
  service?: 's3';
  credentials: Credentials;
  /** The signing time (default: now). */
  now?: Date;
}

export interface PresignInput {
  /** Default GET. */
  method?: string;
  url: string | URL;
  /** Extra headers the request will carry, to be signed (host is always signed). Rarely needed. */
  headers?: Record<string, string>;
  region: string;
  service?: 's3';
  credentials: Credentials;
  /** Seconds the URL stays valid, 1 to 604800 (default 900). */
  expiresIn?: number;
  now?: Date;
}

export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';

/** Headers that proxies and browsers rewrite or add, so a signature over them would break (the AWS SDK skips them too). */
const UNSIGNABLE = new Set(['authorization', 'user-agent', 'accept-encoding', 'connection', 'content-length', 'expect', 'transfer-encoding', 'x-amzn-trace-id']);

const utf8 = new TextEncoder();
const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('SigV4 needs Web Crypto (crypto.subtle), which needs a secure context (https or localhost)');
  return s;
};
const hex = (b: ArrayBuffer): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const bytesOf = (d: Uint8Array | string): BufferSource => (typeof d === 'string' ? utf8.encode(d) : (d as BufferSource));

/** Lower-case hex SHA-256 of bytes or of a string's UTF-8. */
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return hex(await subtle().digest('SHA-256', bytesOf(data)));
}

async function hmac(key: BufferSource, data: string): Promise<ArrayBuffer> {
  const k = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return subtle().sign('HMAC', k, utf8.encode(data));
}

/** RFC 3986: only A-Z a-z 0-9 - _ . ~ stay; everything else %XX in upper case (encodeURIComponent also keeps ! ' ( ) *). */
const encode = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const amzDateOf = (d: Date): string => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const canonicalPath = (u: URL): string => (u.pathname || '/').split('/').map((seg) => encode(decode(seg))).join('/');
const canonicalQuery = (pairs: Iterable<[string, string]>): string =>
  [...pairs]
    .map(([k, v]): [string, string] => [encode(k), encode(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

/** Lower-case name -> trimmed, space-collapsed value, minus the unsignable ones. */
function signable(headers: Record<string, string> = {}): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(headers)) {
    const n = k.toLowerCase();
    if (!UNSIGNABLE.has(n)) m.set(n, String(v).trim().replace(/\s+/g, ' '));
  }
  return m;
}

/** Everything after the canonical request: string to sign, signing key, signature (hex). */
async function sign(canonical: string, amzDate: string, region: string, service: string, secret: string): Promise<{ scope: string; signature: string }> {
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${await sha256Hex(canonical)}`;
  const kDate = await hmac(utf8.encode('AWS4' + secret), day);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  const kSigning = await hmac(kService, 'aws4_request');
  return { scope, signature: hex(await hmac(kSigning, stringToSign)) };
}

/**
 * Signs a request. Returns the headers to send: the given ones plus x-amz-date, x-amz-content-sha256,
 * x-amz-security-token (temporary credentials) and Authorization. `host` is signed (from the URL) but not returned: a
 * browser sets it itself and cannot be told to.
 */
export async function signRequest(input: SignRequestInput): Promise<Record<string, string>> {
  const { method, region, credentials, service = 's3' } = input;
  const url = new URL(input.url);
  const amzDate = amzDateOf(input.now ?? new Date());
  const payloadHash = input.payloadHash ?? (await sha256Hex(input.body ?? ''));

  const toSign = signable(input.headers);
  if (!toSign.has('host')) toSign.set('host', url.host);
  toSign.set('x-amz-date', amzDate);
  toSign.set('x-amz-content-sha256', payloadHash);
  if (credentials.sessionToken) toSign.set('x-amz-security-token', credentials.sessionToken);

  const names = [...toSign.keys()].sort();
  const canonical = [
    method.toUpperCase(),
    canonicalPath(url),
    canonicalQuery(url.searchParams.entries()),
    names.map((n) => `${n}:${toSign.get(n)}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n');
  const { scope, signature } = await sign(canonical, amzDate, region, service, credentials.secretAccessKey);

  const out: Record<string, string> = {};
  const set = (name: string, value: string) => {
    for (const k of Object.keys(out)) if (k.toLowerCase() === name) delete out[k];
    out[name] = value;
  };
  for (const [k, v] of Object.entries(input.headers ?? {})) if (k.toLowerCase() !== 'authorization') out[k] = v;
  set('x-amz-date', amzDate);
  set('x-amz-content-sha256', payloadHash);
  if (credentials.sessionToken) set('x-amz-security-token', credentials.sessionToken);
  set('authorization', `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`);
  return out;
}

/** A presigned URL (credentials in the query string, payload UNSIGNED-PAYLOAD): hand it to fetch or an <a> without headers. */
export async function presignUrl(input: PresignInput): Promise<string> {
  const { region, credentials, service = 's3', method = 'GET', expiresIn = 900 } = input;
  if (!(expiresIn >= 1 && expiresIn <= 604800)) throw new Error('expiresIn must be between 1 and 604800 seconds');
  const url = new URL(input.url);
  const amzDate = amzDateOf(input.now ?? new Date());

  const toSign = signable(input.headers);
  if (!toSign.has('host')) toSign.set('host', url.host);
  const names = [...toSign.keys()].sort();

  const pairs: [string, string][] = [...url.searchParams.entries()];
  pairs.push(
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${credentials.accessKeyId}/${amzDate.slice(0, 8)}/${region}/${service}/aws4_request`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(Math.floor(expiresIn))],
    ['X-Amz-SignedHeaders', names.join(';')],
  );
  if (credentials.sessionToken) pairs.push(['X-Amz-Security-Token', credentials.sessionToken]);
  const query = canonicalQuery(pairs);

  const canonical = [method.toUpperCase(), canonicalPath(url), query, names.map((n) => `${n}:${toSign.get(n)}\n`).join(''), names.join(';'), UNSIGNED_PAYLOAD].join('\n');
  const { signature } = await sign(canonical, amzDate, region, service, credentials.secretAccessKey);
  url.search = `${query}&X-Amz-Signature=${signature}`;
  return url.toString();
}
