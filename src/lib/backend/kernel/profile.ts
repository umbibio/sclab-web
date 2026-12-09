// The connection profile of a Jupyter Server (docs/contracts/kernel-backends.md): where it is and how to authenticate.
// The token is a secret (it runs any code there): it goes into the REST Authorization header and, since a browser can't
// set headers on a WebSocket, into the kernel socket's URL only (Jupyter's own `?token=`; never the page URL). It is
// never logged, never sent to Python, never put into History, params, errors or bug reports: every message built from
// a server reply goes through `scrub`.

export interface KernelProfile {
  /** 'http://localhost:8888/' or the same-origin base_url; always ends with '/' */
  baseUrl: string;
  /** cookie: same origin, X-XSRFToken from the `_xsrf` cookie. An empty token sends no Authorization (a server without
   *  auth). */
  auth: { kind: 'token'; token: string } | { kind: 'cookie' };
  sameOrigin: boolean;
  /** default 'python3' */
  kernelName?: string;
}

/** `<script id="sclab-kernel" type="application/json">{"baseUrl": …}</script>`, injected by the server extension. */
export const PROFILE_SCRIPT_ID = 'sclab-kernel';

/** `url` resolved against `against`, with a trailing slash. */
export function normalizeBase(url: string, against?: string): string {
  const u = new URL(url, against);
  u.search = '';
  u.hash = '';
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.href;
}

/** The server extension's profile (same origin, cookie auth): null when the page has none. Its `baseUrl` is the server's
 *  base_url, a path ('/', '/prefix/'), resolved against the page's origin. A token in it is ignored: the page never
 *  carries one. */
export function profileFromPage(doc: Pick<Document, 'getElementById'>, pageOrigin: string): KernelProfile | null {
  const el = doc.getElementById(PROFILE_SCRIPT_ID);
  if (!el) return null;
  let raw: { baseUrl?: unknown; kernelName?: unknown };
  try {
    raw = JSON.parse(el.textContent || '{}');
  } catch {
    throw new Error('The page has an unreadable kernel profile');
  }
  const baseUrl = normalizeBase(typeof raw.baseUrl === 'string' && raw.baseUrl ? raw.baseUrl : '/', pageOrigin + '/');
  return {
    baseUrl,
    auth: { kind: 'cookie' },
    sameOrigin: new URL(baseUrl).origin === pageOrigin,
    ...(typeof raw.kernelName === 'string' && raw.kernelName ? { kernelName: raw.kernelName } : {}),
  };
}

/** Dev hint `?backend=kernel&kernel=http://localhost:8888/`: the address the connection form starts with (and its
 *  Jupyter kernel segment shown); null unless `backend=kernel`. Nothing connects by itself, the token is typed in the
 *  form (never read from the URL). */
export function devKernelAddress(search: string, pageHref: string): string | null {
  const q = new URLSearchParams(search);
  if (q.get('backend') !== 'kernel') return null;
  return normalizeBase(q.get('kernel') || '/', pageHref);
}

/** The profile of a server the user typed: same origin as the page uses its cookie login (no token); otherwise the
 *  token (an empty one sends no Authorization: a server without auth). */
export function typedProfile(address: string, token: string, pageHref: string): KernelProfile {
  const baseUrl = normalizeBase(address.trim(), pageHref);
  const sameOrigin = new URL(baseUrl).origin === new URL(pageHref).origin;
  if (sameOrigin) return { baseUrl, auth: { kind: 'cookie' }, sameOrigin };
  return { baseUrl, auth: { kind: 'token', token: token.trim() }, sameOrigin };
}

/** "localhost:8888" */
export function kernelHost(p: KernelProfile | string): string {
  return new URL(typeof p === 'string' ? p : p.baseUrl).host;
}

/** "Kernel · localhost:8888" */
export function kernelLabel(p: KernelProfile): string {
  return `Kernel · ${new URL(p.baseUrl).host}`;
}

/** The `_xsrf` cookie's value, as JupyterLab reads it (undecoded). */
export function xsrfCookie(cookie: string): string | undefined {
  const m = cookie.match(/(?:^|;\s*)_xsrf=([^;]*)/);
  return m?.[1] || undefined;
}

/** Headers of every REST call: the token, or the XSRF value in cookie mode. */
export function restHeaders(p: KernelProfile, cookie = ''): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (p.auth.kind === 'token') {
    if (p.auth.token) h.Authorization = `token ${p.auth.token}`;
  } else {
    const x = xsrfCookie(cookie);
    if (x) h['X-XSRFToken'] = x;
  }
  return h;
}

/** Cookies go along only in cookie mode; a token server gets none (no ambient login is used cross-origin). */
export function restCredentials(p: KernelProfile): RequestCredentials {
  return p.auth.kind === 'cookie' ? 'same-origin' : 'omit';
}

export function restUrl(p: KernelProfile, path: string): string {
  return new URL(path.replace(/^\//, ''), p.baseUrl).href;
}

/** The kernel socket: ws(s)://…/api/kernels/<id>/channels?session_id=…[&token=…]. Only the socket carries the token in
 *  its URL (browsers can't set headers on it); never shown, logged or put in an error. */
export function wsUrl(p: KernelProfile, kernelId: string, sessionId: string): string {
  const u = new URL(`api/kernels/${encodeURIComponent(kernelId)}/channels`, p.baseUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('session_id', sessionId);
  if (p.auth.kind === 'token' && p.auth.token) u.searchParams.set('token', p.auth.token);
  return u.href;
}

/** The profile's secrets: what `scrub` (and the bug report) removes. */
export function profileSecrets(p: KernelProfile): string[] {
  if (p.auth.kind !== 'token' || !p.auth.token) return [];
  const t = p.auth.token;
  return [...new Set([t, encodeURIComponent(t), new URLSearchParams({ t }).toString().slice(2)])];
}

/** `text` without the profile's token (raw or URL-encoded). */
export function scrub(text: string, p: KernelProfile): string {
  let out = text;
  for (const s of profileSecrets(p)) if (s) out = out.split(s).join('[redacted]');
  return out;
}
