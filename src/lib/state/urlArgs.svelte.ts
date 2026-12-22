// `?open=<https URL>` and `?server=<address>` in the address (docs/contracts/url-args-viewer-ui.md §1a, §1b;
// docs/contracts/url-args.md; parsing and the allowlist: ../urlArgs.ts). Read once at startup, before the `?demo=` and
// view-link readers (App.svelte), the address bar cleaned of them. Nothing runs by itself: `?open` asks "Open this
// dataset?" (after one check of the URL: its size, or why it can't be reached) and Open goes through the URL tab's open
// path and its size check; `?server` fills the Kernel connect panel (focus in the token field), after "Connect to this
// server?" for a host that isn't local or on the deploy's list (VITE_SCLAB_SERVER_HOSTS). The token never comes from
// the address. Precedence: `?demo` wins over `?open`; `?server`'s dialog comes before `?open`'s; a view link waits for
// the `?open` dataset (viewLinks.hold) and applies once it is open, or shows its banner when the open is dropped.
import { fmtSize } from '../nb';
import { parseOpenArg, parseServerArg, readAddressArgs, serverHostList, URL_ARGS_TEXT as T } from '../urlArgs';
import { viewerMode } from '../viewer/mode';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { kernelUi } from './kernel.svelte';
import { picker, type SourceTab } from './picker.svelte';
import { ui } from './ui.svelte';
import { viewLinks } from './viewLinks.svelte';

/** A dialog the address asks for: one at a time, `?server`'s first. */
export type UrlAsk =
  | { kind: 'open'; url: string; name: string; host: string; size: string }
  | { kind: 'open-refused'; text: string; host: string; mono: boolean }
  | { kind: 'server'; address: string; host: string }
  | { kind: 'server-refused'; text: string };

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

  /** The URL checked as the URL tab checks it (one HEAD request); then "Open this dataset?" or why not. */
  async check(value: string): Promise<void> {
    const o = parseOpenArg(value);
    if (o.kind === 'refuse') {
      this.queue = [...this.queue, { kind: 'open-refused', text: o.text, host: '', mono: false }];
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
      this.queue = [...this.queue, { kind: 'open', url: o.url, name: o.name, host: o.host, size: p.bytes > 0 ? fmtSize(p.bytes) : T.sizeUnknown }];
      return;
    }
    const detail = p ? (p.reach.st === 'failed' ? p.reach.msg : p.cors.msg) : 'No answer';
    this.queue = [...this.queue, { kind: 'open-refused', text: T.cantReach(o.host, detail), host: o.host, mono: true }];
  }

  /** Open: the URL tab's open path (the dataset staged, then the size check; in the workspace, the loader's). */
  async open(): Promise<void> {
    const a = this.ask;
    if (a?.kind !== 'open') return;
    this.next();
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
