// URL arguments `?open=` and `?server=` (docs/contracts/url-args-viewer-ui.md §1a, §1b; docs/contracts/url-args.md): pure
// parsing, the server allowlist and the precedence between arguments. The app's side (dialogs, the open path, the
// Kernel connect panel) is state/urlArgs.svelte.ts. Nothing here reads the page or the network.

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
  unsupported: 'Unsupported file type · use .h5ad, 10x .h5',
  cantReach: (host: string, detail: string) => `Can't reach ${host} · ${detail}`,
  serverTitle: 'Connect to this server?',
  /** after the host (monospace): "<host> isn't on this site's list · it would receive your data and files" */
  notListed: " isn't on this site's list · it would receive your data and files",
  continue: 'Continue',
  httpsRemote: 'Use an https address for remote servers',
  tokenHint: 'Paste the token or the whole line the server printed',
};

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

export type OpenArg =
  | { kind: 'ok'; url: string; name: string; host: string }
  | { kind: 'refuse'; text: string };

/** `?open=<https URL>`: an https address of a .h5ad or 10x .h5 file, else the refusal's words. */
export function parseOpenArg(value: string): OpenArg {
  const v = value.trim();
  let u: URL | null = null;
  try {
    u = new URL(v);
  } catch {
    u = null;
  }
  if (!u || u.protocol !== 'https:' || !u.hostname) return { kind: 'refuse', text: URL_ARGS_TEXT.onlyHttps };
  if (!/\.(h5ad|h5)$/i.test(u.pathname)) return { kind: 'refuse', text: URL_ARGS_TEXT.unsupported };
  const seg = u.pathname.split('/').filter(Boolean).pop() ?? '';
  let name = seg;
  try {
    name = decodeURIComponent(seg);
  } catch {
    /* kept as written */
  }
  return { kind: 'ok', url: u.href, name, host: u.host };
}

// ---------------------------------------------------------------- reading the address

export interface AddressArgs {
  /** `?open=`'s value, null when absent or overruled by `?demo=` */
  open: string | null;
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
export function readAddressArgs(search: string): AddressArgs {
  const q = new URLSearchParams(search);
  const demo = q.has('demo');
  const open = q.has('open') ? (q.get('open') ?? '') : null;
  const server = q.has('server') ? (q.get('server') ?? '') : null;
  q.delete('open');
  if (server !== null) {
    q.delete('server');
    q.delete('token');
  }
  const rest = q.toString();
  return { open: demo ? null : open, server, rest: rest ? `?${rest}` : '' };
}
