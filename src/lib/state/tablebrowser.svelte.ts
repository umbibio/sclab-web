// The "Choose a table" dialog of Attach Metadata (LayoutB.dc.html): a bucket browser that offers table files (csv, tsv,
// txt, gz, xlsx). One instance per open dialog. It starts in the folder the open dataset came from when that was S3,
// else at the root of the most recently used bucket, else at the Other bucket form. The listing is the picker's
// (s3list.svelte.ts); the bucket list is Settings > Storage > S3 connections (s3conn.svelte.ts). A bucket found through
// Other bucket joins that list, and so does the one a table is taken from. A credentialed bucket's option ends in its
// key's last four ("…7Q2F"), or "Reconnect · credentials not kept" when its secret is gone (choosing it opens Reconnect).
import { objectUrl, parseBucket, type S3Location } from '../storage/s3';
import { keySuffix } from '../storage/s3auth';
import { atFolder, bucketId, connLabel, isTableFile, startPlace, tableRows, type Connection, type TableRow } from '../storage/s3conn';
import { s3conn } from './s3conn.svelte';
import { s3connect } from './s3connect.svelte';
import { S3Listing } from './s3list.svelte';

/** The Bucket select's value for "Other bucket…". */
export const OTHER = '__other';

/** What Use table hands over: the https URL to download, the file name, and the source line ("s3 · bucket/dir/"). */
export interface TableChoice {
  url: string;
  name: string;
  where: string;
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

  private origin: S3Location | null;

  constructor(origin: S3Location | null) {
    super();
    this.origin = origin;
  }

  /** Open at the start place. */
  start() {
    const at = startPlace(this.origin, s3conn.list);
    if (at.kind === 'dataset') void this.openLoc(at.loc);
    else if (at.kind === 'bucket') void this.openLoc({ endpoint: at.conn.endpoint, bucket: at.conn.bucket, style: at.conn.style, prefix: '' });
    else this.other = true;
  }

  private openLoc(loc: S3Location) {
    this.sel = '';
    return this.fetchFolder(loc);
  }

  /** The Bucket select's options: the configured buckets, the one shown if it is not among them (removed in Settings
   *  while open), then Other bucket…. */
  get options(): { value: string; label: string }[] {
    const cred = (c: Connection) => (c.auth ? (s3conn.isLost(c) ? ' · Reconnect · credentials not kept' : ` · ${keySuffix(c.auth.keyId)}`) : '');
    const list = s3conn.list.map((c) => ({ value: bucketId(c), label: connLabel(c) + cred(c) }));
    const loc = this.loc;
    if (!this.other && loc && !list.some((o) => o.value === bucketId(loc))) list.push({ value: bucketId(loc), label: connLabel(loc) });
    return [...list, { value: OTHER, label: 'Other bucket…' }];
  }

  /** The select's value. */
  get bucket(): string {
    return this.other || !this.loc ? OTHER : bucketId(this.loc);
  }

  /** The bucket shown has credentials: the lock on the select. */
  get locked(): boolean {
    return !this.other && !!this.loc && !!s3conn.find(this.loc)?.auth;
  }

  /** A choice in the Bucket select. */
  pickBucket(id: string) {
    if (id === OTHER) {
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
    super.go(prefix);
  }

  // ---------- what the dialog shows ----------

  get table(): { rows: TableRow[]; hasLive: boolean } {
    return tableRows(this.folders, this.files, this.q);
  }

  /** The listing is the open dataset's folder: the "Dataset folder" tag. */
  get atDataset(): boolean {
    return !this.other && atFolder(this.loc, this.origin);
  }

  /** The dataset came from S3 and the listing is somewhere else: the "Dataset folder" link. */
  get datasetLink(): boolean {
    return !!this.origin && !this.other && !this.atDataset;
  }

  goDataset() {
    if (!this.origin) return;
    this.other = false;
    void this.openLoc(this.origin);
  }

  /** The count line under the table: "3 items", "1 of 6 items" with the filter, "· more in bucket" past the first page. */
  get count(): string {
    const shown = this.table.rows.length;
    return `${this.q.trim() ? `${shown.toLocaleString('en-US')} of ` : ''}${this.loaded.toLocaleString('en-US')} items${this.next ? ' · more in bucket' : ''}`;
  }

  /** A click on a row: a folder opens, a table file is selected, anything else does nothing. */
  click(r: TableRow) {
    if (r.kind === 'dir') this.go(r.key);
    else if (r.live) this.sel = r.key;
  }

  /** The selected table, or null. Use table: the bucket is marked as just used. */
  choose(key = this.sel): TableChoice | null {
    const loc = this.loc;
    const f = this.files.find((x) => x.key === key);
    if (!loc || !f || !isTableFile(f.name)) return null;
    s3conn.touch(loc);
    return { url: objectUrl(loc, f.key), name: f.name, where: `s3 · ${loc.bucket}/${f.key.slice(0, f.key.length - f.name.length)}` };
  }
}
