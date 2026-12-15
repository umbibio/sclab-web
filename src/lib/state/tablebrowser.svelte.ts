// The "Choose a table" dialog of Attach Metadata (LayoutB.dc.html): a browser that offers table files (csv, tsv, txt,
// gz, xlsx), on the Jupyter server's files (kernel only: "Server files", first in the Source select; the listing is
// serverFiles.svelte.ts' ServerListing) or in a bucket. One instance per open dialog. It starts in the folder the open
// dataset came from (Server files or S3, whichever it was), else, with a kernel, at the server root, else at the root of
// the most recently used bucket, else at the Other bucket form. The S3 listing is the picker's
// (s3list.svelte.ts); the bucket list is Settings > Storage > S3 connections (s3conn.svelte.ts). A bucket found through
// Other bucket joins that list, and so does the one a table is taken from. A credentialed bucket's option ends in its
// key's last four ("…7Q2F"), or "Reconnect · credentials not kept" when its secret is gone (choosing it opens Reconnect).
import { objectUrl, parseBucket, type S3Location } from '../storage/s3';
import { keySuffix } from '../storage/s3auth';
import { atFolder, bucketId, connLabel, isTableFile, startPlace, tableRows, type Connection, type TableRow } from '../storage/s3conn';
import { s3conn } from './s3conn.svelte';
import { s3connect } from './s3connect.svelte';
import { S3Listing, type S3Status } from './s3list.svelte';
import { ServerListing } from './serverFiles.svelte';

/** The Source select's value for "Other bucket…". */
export const OTHER = '__other';
/** ... for "Server files", for "URL" (the last option, in the Web group). */
export const SERVER = '__server';
export const URL_SOURCE = '__url';

/** A table address the app can download: http(s). */
export const isTableUrl = (text: string): boolean => /^https?:\/\/\S+$/i.test(text.trim());
/** under the URL field when it is not an address (on blur or Enter) */
export const URL_INVALID = 'Use an https:// address';

/** What Use table hands over: a table on S3 (the https URL to download, the file name and the source line "s3 · bucket/dir/"),
 *  or one on the server (its contents path, the file name and the source line "server · localhost:8888/dir/"). */
export type TableChoice =
  | { kind: 'url'; url: string; name: string; where: string }
  | { kind: 'server'; path: string; name: string; where: string };

/** The panels of a folder of the server that didn't list. */
export const SERVER_DENIED = "Can't open this folder · permission denied on the server";
export const SERVER_MISSING = 'Folder not found · it may have moved';

/** An option of the Source select; `title` is its tooltip. */
export interface SourceOption {
  value: string;
  label: string;
  title?: string;
}

export class TableBrowser extends S3Listing {
  /** Other bucket…: the form instead of a bucket's listing */
  other = $state(false);
  otName = $state('');
  otEp = $state('');
  otEpOpen = $state(false);
  /** why the Other bucket text isn't a bucket (parseBucket's message) */
  formError = $state('');
  /** the selected table file's key, '' for none */
  sel = $state('');

  /** Server files or a bucket is shown */
  mode = $state<'server' | 's3' | 'url'>('s3');
  /** the URL source's field, and whether it was left (blur or Enter) so that a wrong address is told */
  urlText = $state('');
  urlTouched = $state(false);
  /** the server's folder, listed in Server files mode */
  readonly sv = new ServerListing();

  private origin: S3Location | null;
  /** the folder of the server the open dataset came from (a contents path, '' the root), null for any other source */
  private serverDir: string | null;

  private tableUrl: string | null;
  /** the files that can be picked (a step's file field: its kind's; Settings → Add server file…: any) */
  private readonly accept: (name: string) => boolean;

  constructor(origin: S3Location | null, serverDir: string | null = null, tableUrl: string | null = null, accept: (name: string) => boolean = isTableFile) {
    super();
    this.accept = accept;
    this.origin = origin;
    this.serverDir = serverDir;
    this.tableUrl = tableUrl;
  }

  /** Open at the start place. */
  start() {
    // the table in use came from a pasted URL: the dialog opens on it, the field filled
    if (this.tableUrl) {
      this.mode = 'url';
      this.urlText = this.tableUrl;
      return;
    }
    if (this.serverDir !== null && this.sv.connected) return void this.openServer(this.serverDir);
    if (!this.origin && this.sv.connected) return void this.openServer('');
    const at = startPlace(this.origin, s3conn.list);
    if (at.kind === 'dataset') void this.openLoc(at.loc);
    else if (at.kind === 'bucket') void this.openLoc({ endpoint: at.conn.endpoint, bucket: at.conn.bucket, style: at.conn.style, prefix: '' });
    else this.other = true;
  }

  private openLoc(loc: S3Location) {
    this.mode = 's3';
    this.sel = '';
    return this.fetchFolder(loc);
  }

  /** List a folder of the server (Server files mode); the bucket listing is dropped. */
  private openServer(path: string) {
    this.reset();
    this.mode = 'server';
    this.other = false;
    this.sel = '';
    this.q = '';
    return this.sv.list(path);
  }

  /** The Source select's groups: Server (Server files, a kernel is connected; its title is the host), S3 (the configured
   *  buckets, the one shown if it is not among them (removed in Settings while open), then Other bucket…), Web (URL). */
  get groups(): { label: string; options: SourceOption[] }[] {
    const cred = (c: Connection) => (c.auth ? (s3conn.isLost(c) ? ' · Reconnect · credentials not kept' : ` · ${keySuffix(c.auth.keyId)}`) : '');
    const list: SourceOption[] = s3conn.list.map((c) => ({ value: bucketId(c), label: connLabel(c) + cred(c) }));
    const loc = this.loc;
    if (!this.other && loc && !list.some((o) => o.value === bucketId(loc))) list.push({ value: bucketId(loc), label: connLabel(loc) });
    return [
      ...(this.sv.connected ? [{ label: 'Server', options: [{ value: SERVER, label: 'Server files', title: this.sv.host }] }] : []),
      { label: 'S3', options: [...list, { value: OTHER, label: 'Other bucket…' }] },
      { label: 'Web', options: [{ value: URL_SOURCE, label: 'URL' }] },
    ];
  }

  /** The groups' options in order. */
  get options(): SourceOption[] {
    return this.groups.flatMap((g) => g.options);
  }

  /** The Source select's tooltip: the server's address while Server files is shown. */
  get sourceTitle(): string {
    return this.mode === 'server' ? this.sv.host : '';
  }

  /** The select's value. */
  get bucket(): string {
    return this.mode === 'url' ? URL_SOURCE : this.mode === 'server' ? SERVER : this.other || !this.loc ? OTHER : bucketId(this.loc);
  }

  /** The bucket shown has credentials: the lock on the select. */
  get locked(): boolean {
    return this.mode === 's3' && !this.other && !!this.loc && !!s3conn.find(this.loc)?.auth;
  }

  /** A choice in the Source select. */
  pickBucket(id: string) {
    if (id === URL_SOURCE) {
      this.reset();
      this.mode = 'url';
      this.other = false;
      this.sel = '';
      return;
    }
    if (id === SERVER) {
      void this.openServer('');
      return;
    }
    if (id === OTHER) {
      this.mode = 's3';
      this.other = true;
      this.sel = '';
      this.formError = '';
      this.reset();
      return;
    }
    const c = s3conn.list.find((x) => bucketId(x) === id);
    if (!c) return;
    this.other = false;
    void this.openLoc({ endpoint: c.endpoint, bucket: c.bucket, style: c.style, prefix: '' });
    if (s3conn.isLost(c)) this.reconnect();
  }

  /** "Connect with credentials" (next to List): connected, the bucket is listed. */
  connect() {
    s3connect.open({
      mode: 'new',
      done: (loc) => {
        this.other = false;
        this.otName = '';
        this.formError = '';
        void this.openLoc(loc);
      },
    });
  }

  /** Other bucket… > List. A bucket that answers joins the configured list and is shown as one; one that doesn't
   *  (not found, no CORS) stays in the form with the reason. */
  async list() {
    const name = this.otName.trim();
    if (!name) {
      this.formError = 'Enter a bucket name';
      return;
    }
    const loc = parseBucket(name, this.otEp.trim() || undefined);
    if (typeof loc === 'string') {
      this.formError = loc;
      return;
    }
    this.formError = '';
    const res = await this.openLoc(loc);
    if (res?.ok) {
      s3conn.touch(res.loc);
      this.other = false;
      this.otName = '';
    }
  }

  override go(prefix: string) {
    this.sel = '';
    if (this.mode === 'server') {
      this.q = '';
      void this.sv.list(prefix);
    } else super.go(prefix);
  }

  // ---------- what the dialog shows ----------

  /** The listing's state, of the server or of the bucket shown. */
  get state(): S3Status {
    return this.mode === 'server' ? this.sv.status : this.status;
  }

  /** Breadcrumb: the server ("Server", then the folders; `prefix` is the contents path) or the bucket. */
  override get crumbs(): { label: string; prefix: string }[] {
    if (this.mode !== 'server') return super.crumbs;
    return this.sv.crumbs.map((c, i) => ({ label: i === 0 ? 'Server' : c.label, prefix: c.path }));
  }

  override get loaded(): number {
    return this.mode === 'server' ? this.sv.loaded : super.loaded;
  }

  get table(): { rows: TableRow[]; hasLive: boolean } {
    if (this.mode === 'server') {
      const sv = this.sv;
      return tableRows(
        sv.dirs.map((d) => ({ name: d.name, prefix: d.path })),
        sv.files.map((f) => ({ name: f.name, key: f.path, size: f.size, modified: f.modified })),
        this.q,
        this.accept,
      );
    }
    return tableRows(this.folders, this.files, this.q, this.accept);
  }

  /** The folder shown is the open dataset's: the "Dataset folder" tag. */
  get atDataset(): boolean {
    if (this.mode === 'server') return this.serverDir !== null && this.sv.path === this.serverDir;
    return !this.other && atFolder(this.loc, this.origin);
  }

  /** The dataset came from this server or from S3 and the listing is somewhere else: the "Dataset folder" link. */
  get datasetLink(): boolean {
    if (this.serverDir === null && !this.origin) return false;
    return !(this.mode === 's3' && this.other) && !this.atDataset;
  }

  goDataset() {
    if (this.serverDir !== null && this.sv.connected) void this.openServer(this.serverDir);
    else if (this.origin) {
      this.other = false;
      void this.openLoc(this.origin);
    }
  }

  /** The count line under the table: "3 items", "1 of 6 items" with the filter, "· more in bucket" past the first page. */
  get urlOk(): boolean {
    return isTableUrl(this.urlText);
  }

  /** Use table can go: a table is selected, or a valid address is typed (URL source). */
  get canUse(): boolean {
    return this.mode === 'url' ? this.urlOk : !!this.sel;
  }

  /** The wrong-address line, after the field was left (blur or Enter). */
  get urlError(): string {
    return this.mode === 'url' && this.urlTouched && !this.urlOk ? URL_INVALID : '';
  }

  get count(): string {
    const shown = this.table.rows.length;
    return `${this.q.trim() ? `${shown.toLocaleString('en-US')} of ` : ''}${this.loaded.toLocaleString('en-US')} items${this.next ? ' · more in bucket' : ''}`;
  }

  /** The panel of a server folder that didn't list. */
  get serverError(): { icon: 'lock' | 'search-x' | 'circle-x'; title: string } | null {
    if (this.mode !== 'server' || this.sv.status !== 'error') return null;
    if (this.sv.errorKind === 'denied') return { icon: 'lock', title: SERVER_DENIED };
    if (this.sv.errorKind === 'notfound') return { icon: 'search-x', title: SERVER_MISSING };
    return { icon: 'circle-x', title: this.sv.error };
  }

  /** The selected file's name and size (the line by the buttons), or undefined. */
  get selected(): { name: string; size: number | null } | undefined {
    if (!this.sel) return undefined;
    if (this.mode === 'server') {
      const f = this.sv.files.find((x) => x.path === this.sel);
      return f && { name: f.name, size: f.size };
    }
    const f = this.files.find((x) => x.key === this.sel);
    return f && { name: f.name, size: f.size };
  }

  /** A click on a row: a folder opens, a table file is selected, anything else does nothing. */
  click(r: TableRow) {
    if (r.kind === 'dir') this.go(r.key);
    else if (r.live) this.sel = r.key;
  }

  /** The selected table, or null. Use table: the bucket is marked as just used. */
  choose(key = this.sel): TableChoice | null {
    if (this.mode === 'url') {
      this.urlTouched = true;
      // the address as given: the download names the file itself, the History records the URL
      return this.urlOk ? { kind: 'url', url: this.urlText.trim(), name: '', where: '' } : null;
    }
    if (this.mode === 'server') {
      const f = this.sv.files.find((x) => x.path === key);
      if (!f || !this.accept(f.name)) return null;
      const dir = f.path.split('/').slice(0, -1).join('/');
      return { kind: 'server', path: f.path, name: f.name, where: `server · ${this.sv.host}/${dir ? `${dir}/` : ''}` };
    }
    const loc = this.loc;
    const f = this.files.find((x) => x.key === key);
    if (!loc || !f || !this.accept(f.name)) return null;
    s3conn.touch(loc);
    return { kind: 'url', url: objectUrl(loc, f.key), name: f.name, where: `s3 · ${loc.bucket}/${f.key.slice(0, f.key.length - f.name.length)}` };
  }
}
