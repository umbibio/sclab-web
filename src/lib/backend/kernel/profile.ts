// The connection profile of a Jupyter Server (docs/contracts/kernel-backends.md): where it is and how to authenticate.
// The token is a secret (it runs any code there): it goes into the REST Authorization header and, since a browser can't
// set headers on a WebSocket, into the kernel socket's URL only (Jupyter's own `?token=`; never the page URL). It is
// never logged, never sent to Python, never put into History, params, errors or bug reports: every message built from
// a server reply goes through `scrub`.

import type { LostCause } from '../protocol';

export interface KernelProfile {
  /** 'http://localhost:8888/' or the same-origin base_url; always ends with '/' */
  baseUrl: string;
  /** cookie: same origin, X-XSRFToken from the `_xsrf` cookie. An empty token sends no Authorization (a server without
   *  auth). */
  auth: { kind: 'token'; token: string } | { kind: 'cookie' };
  sameOrigin: boolean;
  /** default 'python3' */
  kernelName?: string;
  /** the page is served by a JupyterHub single-user server (setup 4): the Hub's non-secret facts */
  hub?: HubInfo;
  /** where the same server serves JupyterLab (an absolute path on the page's origin, '/lab'); none: it doesn't (not
   *  installed), or the kernel is another origin's (its URLs would need the token) */
  lab?: string;
}

/** A JupyterHub single-user server's facts, as the server extension injects them (never a token or a cookie). */
export interface HubInfo {
  /** the server's owner */
  user: string;
  /** '' for the default server, else the named server's name */
  serverName: string;
  /** '/hub/' (or '<base_url>hub/') */
  hubPrefix: string;
  /** the Hub's control panel ('/hub/home', or absolute with per-user subdomains) */
  controlPanel: string;
  /** the Hub's login page ('/hub/login') */
  login: string;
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
  let raw: { baseUrl?: unknown; kernelName?: unknown; hub?: unknown; lab?: unknown };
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
    ...hubFromJson(raw.hub, pageOrigin),
    ...labFromJson(raw.lab),
  };
}

/** The profile's `lab`: a path on this origin ('/lab', '/user/al/lab'), nothing else (no scheme, no host, no query). */
function labFromJson(raw: unknown): { lab?: string } {
  if (typeof raw !== 'string' || !/^\/(?!\/)[^?#\\]*$/.test(raw)) return {};
  return { lab: raw.replace(/\/+$/, '') };
}

/** The profile's `hub` (snake_case from the server); none unless every field is there. Its URLs must be http(s), on
 *  this page's origin unless absolute (a Hub with per-user subdomains). */
function hubFromJson(raw: unknown, pageOrigin: string): { hub?: HubInfo } {
  if (!raw || typeof raw !== 'object') return {};
  const h = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  const url = (v: unknown) => {
    const t = str(v);
    if (!t) return null;
    try {
      const u = new URL(t, pageOrigin + '/');
      return u.protocol === 'https:' || u.protocol === 'http:' ? (u.origin === pageOrigin ? u.pathname : u.href) : null;
    } catch {
      return null;
    }
  };
  const user = str(h.user), serverName = str(h.server_name) ?? '', hubPrefix = str(h.hub_prefix), controlPanel = url(h.control_panel), login = url(h.login);
  if (!user || !hubPrefix || !controlPanel || !login) return {};
  return { hub: { user, serverName, hubPrefix, controlPanel, login } };
}

/** Where 'Sign in' goes: the Hub's login with `next` back to this page (a path; the whole URL when the login is on
 *  another host). */
export function hubSignInUrl(hub: HubInfo, pageHref: string): string {
  const page = new URL(pageHref);
  page.hash = '';
  const absolute = /^https?:/i.test(hub.login);
  const next = absolute ? page.href : page.pathname + page.search;
  return `${hub.login}?next=${encodeURIComponent(next)}`;
}

/** Where 'Start server' goes: the Hub's spawn page of this server, `next` back to this page. */
export function hubSpawnUrl(hub: HubInfo, pageHref: string): string {
  const page = new URL(pageHref);
  const login = /^https?:/i.test(hub.login) ? new URL(hub.login) : null;
  const base = (login ? login.origin : '') + hub.hubPrefix.replace(/\/?$/, '/');
  const who = encodeURIComponent(hub.user) + (hub.serverName ? '/' + encodeURIComponent(hub.serverName) : '');
  const next = login ? page.origin + page.pathname : page.pathname;
  return `${base}spawn/${who}?next=${encodeURIComponent(next)}`;
}

/** How a JupyterHub server's answer says the connection lapsed (null: it didn't). Behind the Hub's proxy (checked
 *  against JupyterHub 6.2): signed out, a cookie-authenticated call gets 403 (or, the Hub's own session gone too, a
 *  redirect that ends on its login page); the server stopped, the proxy hands its path to the Hub, which answers 424
 *  (503 with use_legacy_stopped_server_status_code; 502/503 from the proxy while the server is down). */
export function hubLapse(p: KernelProfile, res: Pick<Response, 'status' | 'redirected' | 'headers'>): LostCause | null {
  if (!p.hub) return null;
  if (res.status === 401 || res.status === 403) return 'signedOut';
  if (res.status === 424 || res.status === 502 || res.status === 503) return 'stopped';
  if (res.redirected && /text\/html/i.test(res.headers.get('content-type') ?? '')) return 'signedOut';
  return null;
}

/** The texts of a lapse (state/kernel.svelte.ts shows them; the error of the call that saw it). */
export const HUB_SIGNED_OUT = 'Signed out of JupyterHub';
export const HUB_STOPPED = 'JupyterHub server stopped';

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
