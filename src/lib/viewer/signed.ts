// Signed addresses (sclab-web-mockups/embed-viewer/SPEC.md §3.12): an address with a signature in its query grants
// access for a limited time. It opens normally, but nothing shares it: no link, no embed, and the address without its
// query wherever the app writes one (About, History's load line, the Code script, errors, bug reports). Python may
// fetch it (it has to); the worker's fetch guard (fetchGuard.ts) adds the query to each request, so Python is only
// ever handed the address without it. Pure: no page, no network (the worker imports it too).

/** Query parameters that sign an address (lower case; matched case-insensitively): S3 (SigV4), GCS (V4 and V2),
 *  Azure SAS, CloudFront, and a plain `token`. Other parameters (`?download=1`) are not signatures. */
export const SIGNATURE_PARAMS: ReadonlySet<string> = new Set([
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'x-goog-signature',
  'x-goog-credential',
  'googleaccessid',
  'sig',
  'se',
  'sp',
  'signature',
  'expires',
  'key-pair-id',
  'policy',
  'token',
  'access_token',
]);

const params = (url: string): URLSearchParams | null => {
  try {
    return new URL(url).searchParams;
  } catch {
    return null;
  }
};

/** Whether `url`'s query carries a signature. */
export function isSigned(url: string): boolean {
  const p = params(url);
  if (!p) return false;
  for (const k of p.keys()) if (SIGNATURE_PARAMS.has(k.toLowerCase())) return true;
  return false;
}

/** `url` without its query and fragment. */
export function withoutQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    return u.href;
  } catch {
    return url.replace(/[?#].*$/, '');
  }
}

/** What the app shows or writes for `url`: without its query when signed, else as given. */
export const shownAddress = (url: string): string => (isSigned(url) ? withoutQuery(url) : url);

/** `url`'s query without the `?` ('' when none). */
export function queryOf(url: string): string {
  try {
    return new URL(url).search.replace(/^\?/, '');
  } catch {
    return '';
  }
}

/** `query` (no `?`) added to `url`, after any query it has. */
export function addQuery(url: string, query: string): string {
  if (!query) return url;
  const at = url.indexOf('#');
  const [head, frag] = at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at)];
  return `${head}${head.includes('?') ? '&' : '?'}${query}${frag}`;
}

/** The strings that must not leave the app for a signed `url` (for the bug report's redaction): its signature values
 *  and its whole query, raw and encoded. None for an address that isn't signed. */
export function signedSecrets(url: string): string[] {
  if (!isSigned(url)) return [];
  const q = queryOf(url);
  const out = new Set<string>([q, encodeURIComponent(q)]);
  for (const [k, v] of params(url) ?? []) {
    if (!SIGNATURE_PARAMS.has(k.toLowerCase()) || v.length < 4) continue;
    out.add(v);
    out.add(encodeURIComponent(v));
  }
  return [...out].filter((s) => s.length >= 4);
}

/** `text` with every signed address in it cut to the address without its query. */
export function redactSigned(text: string): string {
  return text.replace(/https?:\/\/[^\s"'<>`]+/g, (m) => {
    // punctuation after an address in a sentence ("…: HTTP 403") isn't part of it
    const tail = /[.,;:)\]]+$/.exec(m)?.[0] ?? '';
    const u = m.slice(0, m.length - tail.length);
    return isSigned(u) ? `${withoutQuery(u)}?…${tail}` : m;
  });
}
