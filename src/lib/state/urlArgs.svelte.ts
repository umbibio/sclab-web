// `?open=<https URL>` and `?server=<address>` in the address (docs/contracts/url-args-viewer-ui.md §1a, §1b;
// docs/contracts/url-args.md; parsing and the allowlist: ../urlArgs.ts). Read once at startup, before the `?demo=` and
// view-link readers (App.svelte), the address bar cleaned of them. Nothing runs by itself: `?open` of a file asks "Open
// this dataset?" (after one check of the URL: its size, or why it can't be reached) and Open goes through the URL tab's
// open path and its size check; `?open` of a Zarr store (or of any other https address, maybe one) asks first, with
// nothing fetched, then Open looks for zarr.json or .zmetadata (no cookies, no referrer) and goes through the URL tab's
// Zarr path (view only); `?server` fills the Kernel connect panel (focus in the token field), after "Connect to this
// server?" for a host that isn't local or on the deploy's list (VITE_SCLAB_SERVER_HOSTS). The token never comes from
// the address. Precedence: `?demo` wins over `?open`; `?server`'s dialog comes before `?open`'s; a view link waits for
// the `?open` dataset (viewLinks.hold) and applies once it is open, or shows its banner when the open is dropped.
import { fmtSize } from '../nb';
import { parseOpenArg, parseServerArg, readAddressArgs, serverHostList, URL_ARGS_TEXT as T, type OpenFormat } from '../urlArgs';
import { viewerMode } from '../viewer/mode';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { kernelUi } from './kernel.svelte';
import { picker, zarrFound, type SourceTab } from './picker.svelte';
import { openView } from './session';
import { ui } from './ui.svelte';
import { viewLinks } from './viewLinks.svelte';

/** A dialog the address asks for: one at a time, `?server`'s first. */
export type UrlAsk =
  | { kind: 'open'; url: string; name: string; host: string; size: string; format: OpenFormat }
  | { kind: 'open-refused'; text: string; host: string; mono: boolean }
  | { kind: 'server'; address: string; host: string }
  | { kind: 'server-refused'; text: string };

/** A check of a Zarr store's address takes at most this long per request (the embed's, SPEC §2.6). */
export const ZARR_CHECK_MS = 8000;

/** What is at a Zarr address: a v3 store (its zarr.json; consolidated or not), a v2 store with consolidated metadata
 *  (.zmetadata), neither (`none`: both missing, or not Zarr JSON), an HTTP error, no answer in time, or a blocked
 *  request (CORS or the host down: the browser hides which). */
export type ZarrCheck =
  | { st: 'v3'; consolidated: boolean }
  | { st: 'v2' }
  | { st: 'none' }
  | { st: 'http'; detail: string }
  | { st: 'timeout' }
  | { st: 'blocked' };

/** Look for zarr.json, then (missing) .zmetadata, at `url` (query and fragment dropped). GETs without cookies or a
 *  referrer, never cached. A missing key: 404, 410, or 403 (anonymous S3 says 403 for a missing key). */
export async function checkZarr(url: string, ms = ZARR_CHECK_MS): Promise<ZarrCheck> {
  const base = url.split(/[?#]/)[0].replace(/\/+$/, '');
  const missing = (status: number) => status === 403 || status === 404 || status === 410;
  const json = async (r: Response): Promise<Record<string, unknown> | null> => {
    try {
      const j: unknown = await r.json();
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  /** one key: its status and, answered, its JSON (the deadline covers the body too) */
  const get = async (key: string): Promise<{ ok: boolean; status: number; detail: string; json: Record<string, unknown> | null } | 'timeout'> => {
    const ctl = new AbortController();
    let late = false;
    const t = setTimeout(() => {
      late = true;
      ctl.abort();
    }, ms);
    try {
      const r = await fetch(`${base}/${key}`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctl.signal });
      const j = r.ok ? await json(r) : null;
      if (late) return 'timeout';
      return { ok: r.ok, status: r.status, detail: `${r.status} ${r.statusText || 'Error'}`, json: j };
    } catch (e) {
      if (late) return 'timeout';
      throw e;
    } finally {
      clearTimeout(t);
    }
  };
  try {
    const v3 = await get('zarr.json');
    if (v3 === 'timeout') return { st: 'timeout' };
    if (v3.json?.zarr_format === 3) return { st: 'v3', consolidated: !!v3.json.consolidated_metadata };
    if (!v3.ok && !missing(v3.status)) return { st: 'http', detail: v3.detail };
    const v2 = await get('.zmetadata');
    if (v2 === 'timeout') return { st: 'timeout' };
    if (v2.json?.metadata && typeof v2.json.metadata === 'object') return { st: 'v2' };
    if (!v2.ok && !missing(v2.status)) return { st: 'http', detail: v2.detail };
    return { st: 'none' };
  } catch {
    return { st: 'blocked' };
  }
}

/** Why a Zarr address can't open here (the refusal's words), or null: it can. Only an address ending in .zarr opens:
 *  sclab.io reads a Zarr URL by that suffix (`?open` of another address that holds a store says so). */
function zarrRefusal(c: ZarrCheck, format: OpenFormat, host: string): { text: string; mono: boolean } | null {
  switch (c.st) {
    case 'blocked':
      return { text: T.cantReach(host, 'Blocked or no answer · server must allow this site (CORS)'), mono: true };
    case 'timeout':
      return { text: T.cantReach(host, T.noAnswer), mono: true };
    case 'http':
      return { text: T.cantReach(host, c.detail), mono: true };
    case 'none':
      return { text: T.notZarr, mono: false };
    case 'v3':
      if (!c.consolidated) return { text: T.noConsolidated, mono: false };
  }
  return format === 'zarr' ? null : { text: T.zarrSuffix, mono: false };
}

/** The dataset staged is a Zarr (read lazily, no size check). */
const stagedZarr = () => dataset.pending?.info.format === 'zarr';

/** The deploy's server list (VITE_SCLAB_SERVER_HOSTS, comma-separated; empty by default). */
export function deployServerHosts(): string[] {
  return serverHostList(import.meta.env.VITE_SCLAB_SERVER_HOSTS as string | undefined);
}

class UrlArgs {
  /** the dialogs waiting, the first one shown */
  queue = $state<UrlAsk[]>([]);
  /** the `?open` URL is being checked (no dialog yet) */
  checking = $state(false);
  /** `?open`'s dataset is opening: a waiting view link holds until it is open (or dropped) */
  private waiting = false;
  /** the URL tab as it was before the check: put back when the open is dropped */
  private before: { tab: SourceTab; text: string } | null = null;
  /** for tests: the server list (else the deploy's) */
  hosts: string[] | null = null;

  get ask(): UrlAsk | null {
    return this.queue[0] ?? null;
  }

  private next() {
    this.queue = this.queue.slice(1);
  }

  /** The arguments of the address, the address bar cleaned of them (the rest of the query and the fragment kept). */
  read(loc: Pick<Location, 'pathname' | 'search' | 'hash'> | undefined = typeof location !== 'undefined' ? location : undefined): { open: string | null; server: string | null } {
    if (!loc) return { open: null, server: null };
    const args = readAddressArgs(loc.search);
    if (args.open === null && args.server === null && args.rest === loc.search) return args;
    try {
      history.replaceState(history.state, '', `${loc.pathname}${args.rest}${loc.hash}`);
    } catch {
      // a sandboxed page: the arguments stay, they were read
    }
    return args;
  }

  /** Startup: `?server` (its dialog, or the panel filled), then `?open` (checked, then its dialog). */
  start(loc?: Pick<Location, 'pathname' | 'search' | 'hash'>): Promise<void> {
    if (viewerMode.on) return Promise.resolve(); // the published viewer ignores ?open and ?server
    const { open, server } = this.read(loc);
    if (server !== null) this.server(server);
    if (open === null) return Promise.resolve();
    viewLinks.hold = true; // a view link in the same address waits for this dataset
    return this.check(open);
  }

  // ---------------------------------------------------------------- ?server=

  /** Local or listed: the panel filled at once; another https host: asked first; remote http: refused; junk, or the
   *  page is the local app (its own kernel, no form): nothing. */
  server(value: string) {
    if (kernelUi.local) return;
    const s = parseServerArg(value, this.hosts ?? deployServerHosts());
    if (s.kind === 'listed') kernelUi.prefillServer(s.address);
    else if (s.kind === 'other') this.queue = [...this.queue, { kind: 'server', address: s.address, host: s.host }];
    else if (s.kind === 'http') this.queue = [...this.queue, { kind: 'server-refused', text: T.httpsRemote }];
  }

  /** "Connect to this server?" Continue: the same filled panel. */
  continueServer() {
    const a = this.ask;
    if (a?.kind !== 'server') return;
    this.next();
    kernelUi.prefillServer(a.address);
  }

  // ---------------------------------------------------------------- ?open=

  /** A file: the URL checked as the URL tab checks it (one HEAD request); then "Open this dataset?" or why not. A Zarr
   *  store (or maybe one): "Open this dataset?" at once, nothing fetched (its check comes after Open). */
  async check(value: string): Promise<void> {
    const o = parseOpenArg(value);
    if (o.kind === 'refuse') {
      this.queue = [...this.queue, { kind: 'open-refused', text: o.text, host: '', mono: false }];
      return;
    }
    if (o.format !== 'file') {
      this.queue = [...this.queue, { kind: 'open', url: o.url, name: o.name, host: o.host, size: T.sizeUnknown, format: o.format }];
      return;
    }
    this.before = { tab: picker.tab, text: picker.urlText };
    picker.urlText = o.url;
    this.checking = true;
    try {
      await picker.checkUrl();
    } finally {
      this.checking = false;
    }
    const p = picker.probe?.url === o.url ? picker.probe : null;
    if (p && p.reach.st === 'ok' && p.cors.st === 'ok') {
      this.queue = [...this.queue, { kind: 'open', url: o.url, name: o.name, host: o.host, size: p.bytes > 0 ? fmtSize(p.bytes) : T.sizeUnknown, format: 'file' }];
      return;
    }
    const detail = p ? (p.reach.st === 'failed' ? p.reach.msg : p.cors.msg) : 'No answer';
    this.queue = [...this.queue, { kind: 'open-refused', text: T.cantReach(o.host, detail), host: o.host, mono: true }];
  }

  /** Open: the URL tab's open path (the dataset staged, then the size check; in the workspace, the loader's). A Zarr
   *  store is checked first (zarr.json or .zmetadata), then takes the URL tab's Zarr path: read in place, view only. */
  async open(): Promise<void> {
    const a = this.ask;
    if (a?.kind !== 'open' || this.checking) return;
    if (a.format !== 'file') {
      // the dialog stays (Open off) while the store is checked; Cancel drops it
      this.checking = true;
      let c: ZarrCheck;
      try {
        c = await checkZarr(a.url);
      } finally {
        this.checking = false;
      }
      if (this.ask !== a) return; // canceled meanwhile
      this.next();
      const no = zarrRefusal(c, a.format, a.host);
      if (no) {
        this.queue = [{ kind: 'open-refused', text: no.text, host: a.host, mono: no.mono }, ...this.queue];
        return;
      }
      picker.urlText = a.url;
      picker.probe = zarrFound(a.url);
    } else this.next();
    this.before = null;
    picker.tab = 'url';
    picker.linkedUrl = a.url;
    const src = picker.source;
    if (!src || dataset.opening || dataset.pending) {
      this.drop();
      return;
    }
    if (ui.screen === 'workspace' && !datasets.loader) datasets.add();
    this.waiting = true;
    try {
      await dataset.prepare(src);
      // a Zarr skips the size check: it opens in view only (as the URL tab's Open)
      if (stagedZarr()) await openView();
    } catch {
      // shown in Selected data, as for the URL tab
    }
    this.settle();
  }

  /** Cancel, or Close of a refusal: nothing opens; the URL tab as it was; a waiting view link shows its banner. */
  dismiss() {
    const a = this.ask;
    if (!a) return;
    this.next();
    if (a.kind === 'open' || a.kind === 'open-refused') this.drop();
  }

  private drop() {
    if (this.before) {
      picker.urlText = this.before.text;
      picker.tab = this.before.tab;
      this.before = null;
    }
    this.waiting = false;
    viewLinks.hold = false;
  }

  /** `?open`'s dataset opened, or its open was canceled or failed (nothing staged or opening): a waiting view link goes
   *  on (applies, or its banner). The effect below calls this on every change of those. */
  settle() {
    if (!this.waiting || dataset.opening || dataset.pending) return;
    this.waiting = false;
    viewLinks.hold = false;
  }
}

export const urlArgs = new UrlArgs();

$effect.root(() => {
  $effect(() => {
    void dataset.opening;
    void dataset.pending;
    urlArgs.settle();
  });
});
