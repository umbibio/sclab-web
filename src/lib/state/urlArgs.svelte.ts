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
// The link's roles, title, basis and color (HANDOFF "?open= with roles, title, basis, color"): the dialog shows the title
// (the file name under it) and the roles; after Open the roles are checked against the file's matrices (as the size
// check's Layer roles section sees them): every one accepted and nothing else to choose, the file opens with them at
// once when it fits ("Layer roles set from the link", Change); otherwise the Layer roles section (a Zarr: the step)
// shows them prefilled, a refused one unset with its note. The title becomes the dataset's name; basis and color set the
// first plot, a name the data lacks noted ("Not in this dataset: …"). An address without a file type where no Zarr
// store is found is read as a file (an .h5ad).
import { fmtSize } from '../nb';
import type { ExpressionInfo, LayerKind, LayerRole, LayerRoles } from '../backend/protocol';
import { verdict } from '../ui/sizecheck/verdict';
import { answersRedirect, followedResponse, LINK_GET, linkGet, linkHostRefusal, LinkRedirectError, mayRedirect, parseOpenArg, parseServerArg, parseTitle, readAddressArgs, serverHostList, URL_ARGS_TEXT as T, type LinkArgs, type LinkRole, type OpenFormat, type OpenRequest } from '../urlArgs';
import { viewerMode } from '../viewer/mode';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { checkLinkRoles, ROLES_STEP, type LinkRolesCheck, type RolesForm } from './expression';
import { kernelUi } from './kernel.svelte';
import { picker, zarrFound, type SourceTab } from './picker.svelte';
import { plots } from './plots.svelte';
import { runtime } from './runtime.svelte';
import { openPending, openView } from './session';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { viewLinks } from './viewLinks.svelte';

/** A dialog the address asks for: one at a time, `?server`'s first. `open`: the link's title and roles shown too, and
 *  `opens` (more than one `open` in the link: only the first opens); `fileUrl` / `fileName` (maybe a Zarr store): the
 *  address read as a file when no store is found there. */
export type UrlAsk =
  | {
      kind: 'open';
      url: string;
      name: string;
      host: string;
      size: string;
      format: OpenFormat;
      title?: string | null;
      roles?: [string, LinkRole][] | null;
      fileUrl?: string;
      fileName?: string;
      opens?: number;
    }
  | { kind: 'open-refused'; text: string; host: string; mono: boolean }
  | { kind: 'server'; address: string; host: string }
  | { kind: 'server-refused'; text: string };

/** A check of a Zarr store's address takes at most this long per request (the embed's, SPEC §2.6). */
export const ZARR_CHECK_MS = 8000;

/** What is at a Zarr address: a v3 store (its zarr.json; consolidated or not), a v2 store with consolidated metadata
 *  (.zmetadata), neither (`none`: both missing, or not Zarr JSON), an HTTP error, no answer in time, or a blocked
 *  request (CORS or the host down: the browser hides which), or a redirect refused (`detail`: its words). */
export type ZarrCheck =
  | { st: 'v3'; consolidated: boolean }
  | { st: 'v2' }
  | { st: 'none' }
  | { st: 'http'; detail: string }
  | { st: 'timeout' }
  | { st: 'redirect'; detail: string }
  | { st: 'blocked' };

/** Look for zarr.json, then (missing) .zmetadata, at `url` (query and fragment dropped). GETs without cookies or a
 *  referrer, never cached, no redirect but a listed host's (linkGet, followedResponse). Its host was checked first (check, open: linkHostRefusal). A
 *  missing key: 404, 410, or 403 (anonymous S3 says 403 for a missing key). */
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
  /** the address asked last */
  let asked = '';
  /** one key: its status and, answered, its JSON (the deadline covers the body too) */
  const get = async (key: string): Promise<{ ok: boolean; status: number; detail: string; json: Record<string, unknown> | null } | 'timeout'> => {
    const ctl = new AbortController();
    let late = false;
    const t = setTimeout(() => {
      late = true;
      ctl.abort();
    }, ms);
    try {
      asked = `${base}/${key}`;
      const r = followedResponse(await fetch(asked, { ...linkGet(asked), signal: ctl.signal }), asked);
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
  } catch (e) {
    if (e instanceof LinkRedirectError) return { st: 'redirect', detail: e.message };
    const ask = () => fetch(asked, { ...LINK_GET, redirect: 'manual', signal: AbortSignal.timeout(ms) });
    return !mayRedirect(asked) && (await answersRedirect(ask)) ? { st: 'redirect', detail: T.redirects } : { st: 'blocked' };
  }
}

/** Why a Zarr address can't open here (the refusal's words), or null: it can, whatever its name (sclab reads it with
 *  format="zarr"). */
function zarrRefusal(c: ZarrCheck, host: string): { text: string; mono: boolean } | null {
  switch (c.st) {
    case 'blocked':
      return { text: T.cantReach(host, T.blocked), mono: true };
    case 'timeout':
      return { text: T.cantReach(host, T.noAnswer), mono: true };
    case 'redirect':
    case 'http':
      return { text: T.cantReach(host, c.detail), mono: true };
    case 'none':
      return { text: T.notZarr, mono: false };
    case 'v3':
      if (!c.consolidated) return { text: T.noConsolidated, mono: false };
  }
  return null;
}

/** The dataset staged is a Zarr (read lazily, no size check). */
const stagedZarr = () => dataset.pending?.info.format === 'zarr';

/** The deploy's blocked hosts besides the reader's own list (the viewer deploy's viewer.json; none in the app). */
const deployBlocked = (): readonly string[] => viewerMode.config?.blocked_hosts ?? [];

/** The deploy's server list (VITE_SCLAB_SERVER_HOSTS, comma-separated; empty by default). */
export function deployServerHosts(): string[] {
  return serverHostList(import.meta.env.VITE_SCLAB_SERVER_HOSTS as string | undefined);
}

/** What the link asks of the dataset once it is open. */
interface LinkPlan {
  /** the address the dataset opens from (the source's url) */
  url: string;
  roles: [string, LinkRole][] | null;
  title: string | null;
  basis: string | null;
  color: string | null;
  /** the link's parameters dropped (not valid): one note once open */
  ignored: string[];
  /** the roles checked against the file (after staging); null: not checked (no roles, or no Layer roles section) */
  check: LinkRolesCheck | null;
  /** the form the size check was prefilled with (all accepted): unchanged at Open, the toast says they came from the link */
  prefilled: RolesForm | null;
  /** a Zarr: the step Layer roles prefilled once open (view only; running it loads the store) */
  step: boolean;
}

class UrlArgs {
  /** the dialogs waiting, the first one shown */
  queue = $state<UrlAsk[]>([]);
  /** the link's dataset arguments while its dataset opens; done (null) once applied or dropped */
  private plan: LinkPlan | null = null;
  /** the first plot from the link and the parameters it dropped (the `?open` values, read at start) */
  private linkView: Pick<LinkArgs, 'basis' | 'color' | 'ignored'> = { basis: null, color: null, ignored: [] };
  /** a link's refused roles, for the step Layer roles (a Zarr opened view only): its rows' notes, for that dataset */
  stepRefused = $state<{ id: string; refused: Record<string, string> } | null>(null);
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
  read(loc: Pick<Location, 'pathname' | 'search' | 'hash'> | undefined = typeof location !== 'undefined' ? location : undefined): { open: string | null; server: string | null; link: LinkArgs | null } {
    if (!loc) return { open: null, server: null, link: null };
    // the whole link's length (the origin too, when known): LINK_MAX
    const href = (loc as Partial<Location>).href;
    const args = readAddressArgs(loc.search, href ? href.length : `${loc.pathname}${loc.search}${loc.hash}`.length);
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
    const { open, server, link } = this.read(loc);
    if (server !== null) this.server(server);
    if (open === null || !link) return Promise.resolve();
    if (link.refuse) {
      this.queue = [...this.queue, { kind: 'open-refused', text: link.refuse, host: '', mono: false }];
      return Promise.resolve();
    }
    for (const n of link.notes) console.info(`?open: ${n}`);
    viewLinks.hold = true; // a view link in the same address waits for this dataset
    this.linkView = { basis: link.basis, color: link.color, ignored: link.ignored };
    return this.check(link.opens[0], link.opens.length);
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
  async check(req: string | OpenRequest, opens = 1): Promise<void> {
    const r: OpenRequest = typeof req === 'string' ? { open: req, roles: null, title: null } : req;
    const o = parseOpenArg(r.open);
    if (o.kind === 'refuse') {
      this.queue = [...this.queue, { kind: 'open-refused', text: o.text, host: '', mono: false }];
      return;
    }
    // the reader's host check before any request: no private or loopback host, no wildcard DNS, no user or password
    const blocked = linkHostRefusal(o.url, deployBlocked());
    if (blocked) {
      this.queue = [...this.queue, { kind: 'open-refused', text: blocked, host: o.host, mono: true }];
      return;
    }
    const extra = { ...(r.title ? { title: r.title } : {}), ...(r.roles ? { roles: r.roles } : {}), ...(opens > 1 ? { opens } : {}) };
    if (o.format !== 'file') {
      const file = o.fileUrl ? { fileUrl: o.fileUrl, fileName: o.fileName } : {};
      this.queue = [...this.queue, { kind: 'open', url: o.url, name: o.name, host: o.host, size: T.sizeUnknown, format: o.format, ...extra, ...file }];
      return;
    }
    this.before = { tab: picker.tab, text: picker.urlText };
    picker.urlText = o.url;
    picker.linkProbe = o.url;
    this.checking = true;
    try {
      await picker.checkUrl();
    } finally {
      this.checking = false;
    }
    const p = picker.probe?.url === o.url ? picker.probe : null;
    if (p && p.reach.st === 'ok' && p.cors.st === 'ok') {
      this.queue = [...this.queue, { kind: 'open', url: o.url, name: o.name, host: o.host, size: p.bytes > 0 ? fmtSize(p.bytes) : T.sizeUnknown, format: 'file', ...extra }];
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
    // the host again (check refused it before the dialog): no request to a host the reader refuses
    const refused = linkHostRefusal(a.url, deployBlocked()) ?? (a.fileUrl ? linkHostRefusal(a.fileUrl, deployBlocked()) : null);
    if (refused) {
      this.next();
      this.queue = [{ kind: 'open-refused', text: refused, host: a.host, mono: true }, ...this.queue];
      return;
    }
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
      let no = zarrRefusal(c, a.host);
      // maybe a Zarr store and none found (an API's download link: no file type in its path): read it as a file, when
      // the address answers as one (HEAD, or a GET of its first byte)
      const asFile = !!no && a.format === 'maybe-zarr' && !!a.fileUrl && !(c.st === 'v3' && !c.consolidated) && (await this.fileAnswers(a));
      if (this.ask !== a) return; // canceled meanwhile
      // not a store, and its file address redirects where it may not: that is why
      const redirected = picker.probe?.url === a.fileUrl ? picker.probe?.reach.msg : undefined;
      if (no && !asFile && (redirected === T.redirects || redirected === T.redirectBlocked)) no = { text: T.cantReach(a.host, redirected), mono: true };
      this.next();
      if (no && !asFile) {
        picker.fileAt = null;
        this.queue = [{ kind: 'open-refused', text: no.text, host: a.host, mono: no.mono }, ...this.queue];
        return;
      }
      if (!asFile) {
        picker.urlText = a.url;
        picker.zarrAt = a.url; // a Zarr store whatever its name: opened with format="zarr"
        picker.probe = zarrFound(a.url);
      }
    } else this.next();
    this.before = null;
    picker.tab = 'url';
    const url = picker.urlText.trim();
    picker.linkedUrl = url;
    const src = picker.source;
    if (!src || dataset.opening || dataset.pending) {
      this.drop();
      return;
    }
    if (ui.screen === 'workspace' && !datasets.loader) datasets.add();
    this.waiting = true;
    this.plan = { url, roles: a.roles ?? null, title: a.title ?? null, ...this.linkView, check: null, prefilled: null, step: false };
    try {
      await dataset.prepare(src);
      // a Zarr skips the size check: it opens in view only (as the URL tab's Open); its roles go to the step
      if (stagedZarr()) {
        this.checkRoles(true);
        await openView();
      } else if (this.checkRoles(false)) await openPending(null);
    } catch {
      // shown in Selected data, as for the URL tab
    }
    this.settle();
  }

  /** A maybe-Zarr address as a file: the URL tab holds it as one (named `fileName`) and checks it. */
  private async fileAnswers(a: Extract<UrlAsk, { kind: 'open' }>): Promise<boolean> {
    this.before ??= { tab: picker.tab, text: picker.urlText };
    picker.fileAt = { url: a.fileUrl!, name: a.fileName! };
    picker.urlText = a.fileUrl!;
    picker.linkProbe = a.fileUrl!;
    this.checking = true;
    try {
      await picker.checkUrl();
    } finally {
      this.checking = false;
    }
    const p = picker.probe?.url === a.fileUrl ? picker.probe : null;
    return !!p && p.reach.st === 'ok' && p.cors.st === 'ok';
  }

  /** The link's roles against the staged file's matrices (dataset.pending: its Layer roles section): the section
   *  prefilled, refused rows noted. A file without the section that the roles all fit (X alone as raw counts): Open
   *  sends them as they are. A file saved by sclab, or no roles in the link: nothing. Returns whether to open at once:
   *  every role accepted, nothing else to choose, and the size check says it fits. `zarr`: checked once open, against
   *  the step Layer roles (a remote store's inspect reads no matrix: finish). */
  private checkRoles(zarr: boolean): boolean {
    const plan = this.plan;
    const p = dataset.pending;
    if (!plan?.roles || !p) return false;
    if (zarr) {
      plan.step = true;
      return false;
    }
    const info = p.info.expression;
    if (!info || info.from_sclab) return false;
    const c = checkLinkRoles(info, plan.roles as [string, LayerRole][], T.roleRefused);
    plan.check = c;
    if (!info.show) {
      // no section to show the notes in: only roles that all fit are sent; the others aren't used
      if (!c.accepted) return false;
      p.expression = c.form;
    } else {
      p.expression = c.form;
      p.refused = c.refused;
    }
    if (!c.accepted) return false;
    plan.prefilled = c.form;
    const live = datasets.liveRecs;
    const kernel = runtime.backend.kind === 'kernel' ? { used: runtime.memory?.used ?? null, ...(live.length ? { live: live.reduce((n, d) => n + d.bytes, 0), n: live.length } : {}) } : null;
    return p.phase === 'check' && verdict(p.info, null, null, false, kernel).level === 'ok';
  }

  /** Cancel, or Close of a refusal: nothing opens; the URL tab as it was; a waiting view link shows its banner. */
  dismiss() {
    const a = this.ask;
    if (!a) return;
    this.next();
    if (a.kind === 'open' || a.kind === 'open-refused') this.drop();
  }

  private drop() {
    this.plan = null;
    picker.fileAt = null;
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
    if (this.waiting && !dataset.opening && !dataset.pending) {
      this.waiting = false;
      viewLinks.hold = false;
    }
    if (!this.waiting && this.plan) void this.finish();
  }

  /** The link's dataset is open (and the workspace ready): its name, its first plot, its roles' toast or the step
   *  prefilled, and one note for what the data lacks. Dropped when another dataset opened, or none did. */
  async finish(): Promise<void> {
    const plan = this.plan;
    if (!plan || this.waiting || dataset.opening || dataset.pending) return;
    const src = dataset.source;
    const rec = datasets.current;
    if (!src || src.kind !== 'url' || src.url !== plan.url || !rec || !dataset.summary) {
      this.plan = null; // canceled or failed: nothing to apply
      return;
    }
    if (!viewLinks.ready) return; // again when the workspace is ready (the effect below)
    this.plan = null;
    // a Zarr, view only: the roles checked against the step Layer roles' matrices (read from the store once open)
    const key = plan.step ? rolesKey() : undefined;
    if (key && plan.roles) {
      if (!steps.panels[key]?.layer_roles) await steps.refreshPanel(key);
      if (dataset.source !== src) return; // another dataset meanwhile
      const info = stepInfo(key);
      plan.check = info ? checkLinkRoles(info, plan.roles as [string, LayerRole][], T.roleRefused) : null;
    }
    const missing = [...(plan.check?.missing ?? []), ...plots.applyLinkPlot(plan.basis, plan.color)];
    const c = plan.check;
    if (key && c) {
      // the step Layer roles prefilled and picked (running it loads the store), refused rows noted
      steps.setValue(key, 'roles', { ...c.form.roles });
      steps.setValue(key, 'analyze', c.form.analyze);
      this.stepRefused = Object.keys(c.refused).length ? { id: rec.id, refused: c.refused } : null;
      openRolesStep();
    } else if (plan.prefilled && sameRoles(dataset.summary.expression?.open?.roles, plan.prefilled.roles)) {
      toasts.push('success', T.rolesSet, { label: T.change, run: openRolesStep });
    }
    if (missing.length) toasts.push('warning', T.notInDataset(missing));
    if (plan.ignored.length) toasts.push('warning', T.ignored(plan.ignored));
    if (plan.title) {
      // a view link in the same address names the dataset as the file does: it applies first
      const applying = viewLinks.maybeApply();
      if (applying) await applying;
      const name = (t: string) => t.replace(/[/\\]/g, '-');
      await datasets.nameFromLink(rec.id, name(plan.title));
      const recorded = await recordedTitle();
      if (recorded && datasets.currentId === rec.id) await datasets.nameFromLink(rec.id, name(recorded));
    }
  }
}

/** The title the open data records in its dataset info, as plain text (it wins over the link's `title=`); null when it
 *  records none, or it can't be read. */
async function recordedTitle(): Promise<string | null> {
  try {
    const d = await runtime.backend.call('dataset_info.get', { by: null, columns: [] });
    return typeof d.info.title === 'string' ? parseTitle(d.info.title) : null;
  } catch {
    return null;
  }
}

/** The step Layer roles' matrices as a file's (inspect's `expression`), for a link's roles: null when the step has none,
 *  or roles are recorded for the data (its own stand). A store written by sclab.io.write_web_zarr records none: the
 *  link's roles go to the step. */
function stepInfo(key: string): ExpressionInfo | null {
  const panel = steps.panels[key];
  const lr = panel?.layer_roles;
  if (!lr || lr.recorded) return null;
  const roles = (panel.params.roles?.value ?? {}) as LayerRoles;
  const has_x = lr.has_x ?? lr.matrices.some((m) => m.name === 'X');
  return { has_x, from_sclab: false, layers: lr.matrices as LayerKind[], show: true, roles, analyze: null };
}

/** The step Layer roles' key in the row, if any. */
const rolesKey = () => steps.items.find((i) => i.step.name === ROLES_STEP)?.key;

/** The toast's Change: the step Layer roles. */
function openRolesStep() {
  const key = rolesKey();
  if (!key) return;
  ui.goto('analyze');
  steps.pick(key);
}

const sameRoles = (a: Record<string, string> | undefined, b: Record<string, string>) =>
  !!a && Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] === v);

export const urlArgs = new UrlArgs();

$effect.root(() => {
  $effect(() => {
    void dataset.opening;
    void dataset.pending;
    void viewLinks.ready;
    urlArgs.settle();
  });
});
