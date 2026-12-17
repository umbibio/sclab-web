// The picker's S3 tab (Picker.dc.html): the bucket form, recent buckets and the listing of one folder at a time
// (public buckets, read-only; storage/s3.ts does the requests). A folder row carries no size and no mtx badge, since
// that would take a request per folder: a `.zarr` keeps the badge its name gives, and a folder with 10x mtx files is
// recognized from its own listing once entered (the bar at the top of the table). What gets selected goes to the
// picker (`setS3Object`, `setS3Mtx`) next to the other sources' selections.
import { detectMtx } from '../storage/mtx';
import { formatOf, objectUrl, parseBucket, type S3Location } from '../storage/s3';
import { datasetReaders, picker, type Format } from './picker.svelte';
import { s3conn } from './s3conn.svelte';
import { S3Listing } from './s3list.svelte';

export type { S3Status } from './s3list.svelte';

export interface Recent {
  endpoint: string;
  bucket: string;
  prefix: string;
  style: S3Location['style'];
  /** ms since epoch */
  at: number;
}

export interface Row {
  kind: 'dir' | 'file';
  name: string;
  /** a folder's full prefix (ends in `/`), a file's key */
  key: string;
  /** badge: '.h5ad', '10x h5' or 'Zarr · view only'; a plugin's type: its suffix */
  badge: string;
  fmt: Format | '';
  /** a file the app opens, or a .zarr folder */
  openable: boolean;
  zarr: boolean;
  size: number | null;
  modified: string;
}

const RECENT_KEY = 'sclab.s3.recent';
const RECENT_MAX = 8;
/** Pages fetched at most when a folder is selected as a dataset and its listing is not complete. */
const MAX_PAGES = 20;

function loadRecents(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[];
    return Array.isArray(v) ? v.filter((r) => r && r.endpoint && r.bucket && (r.style === 'path' || r.style === 'virtual')) : [];
  } catch {
    return [];
  }
}

const BADGE: Record<string, string> = { h5ad: '.h5ad', '10x-h5': '10x h5', zarr: 'Zarr · view only' };
/** The listing's format names are s3.ts's; the picker's are its own. */
const PICKER_FMT: Record<string, Format> = { h5ad: 'h5ad', '10x-h5': 'h5', zarr: 'zarr' };

/** A path inside a .zarr folder (its chunks and metadata): not datasets, no mtx bar. */
const inZarr = (prefix: string) => /(^|\/)[^/]+\.zarr(\/|$)/i.test(prefix);

/** "Today", "Yesterday", "12 Nov", "Just now" (under a minute). */
export function lastUsed(at: number, now = Date.now()): string {
  if (now - at < 60_000) return 'Just now';
  const d = new Date(at);
  const n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`;
}

class S3Browser extends S3Listing {
  /** the Bucket field */
  input = $state('');
  /** "S3-compatible endpoint": Endpoint, Bucket and Prefix fields instead */
  epOpen = $state(false);
  epUrl = $state('');
  epBucket = $state('');
  epPrefix = $state('');
  /** why the form's text isn't a bucket (parseBucket's message) */
  formError = $state('');
  recents = $state<Recent[]>(loadRecents());

  /** The location the form describes, or a terse reason it can't. */
  private fromForm(): S3Location | string {
    if (this.epOpen) {
      const bucket = this.epBucket.trim();
      if (!bucket) return 'Enter a bucket name';
      const prefix = this.epPrefix.trim().replace(/^\/+/, '');
      return parseBucket(prefix ? `${bucket}/${prefix}` : bucket, this.epUrl.trim() || undefined);
    }
    return parseBucket(this.input);
  }

  /** List: the bucket (and prefix) the form names. */
  list() {
    const loc = this.fromForm();
    if (typeof loc === 'string') {
      this.formError = loc;
      return;
    }
    this.formError = '';
    void this.open(loc);
  }

  /** List a recent bucket. */
  listRecent(r: Recent) {
    this.formError = '';
    void this.open({ endpoint: r.endpoint, bucket: r.bucket, prefix: r.prefix, style: r.style });
  }

  removeRecent(r: Recent) {
    this.recents = this.recents.filter((x) => x !== r);
    this.saveRecents();
  }

  private saveRecents() {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(this.recents));
    } catch {
      // storage off: recents last the session
    }
  }

  private remember(loc: S3Location) {
    const same = (r: Recent) => r.endpoint === loc.endpoint && r.bucket === loc.bucket && r.prefix === loc.prefix;
    this.recents = [{ endpoint: loc.endpoint, bucket: loc.bucket, prefix: loc.prefix, style: loc.style, at: Date.now() }, ...this.recents.filter((r) => !same(r))].slice(0, RECENT_MAX);
    this.saveRecents();
    s3conn.touch(loc); // a bucket you open is added to Settings > Storage > S3 connections
  }

  /** Start listing `loc`'s folder: the first page, replacing what is shown. */
  async open(loc: S3Location, remember = true): Promise<void> {
    const res = await this.fetchFolder(loc);
    if (!res || !remember) return;
    if (res.ok) this.remember(res.loc);
    else if (res.error.kind !== 'not-found') this.remember(loc);
  }

  // ---------- what the table shows ----------

  /** Rows (folders first), after the filter. */
  get rows(): Row[] {
    const q = this.q.trim().toLowerCase();
    const out: Row[] = [];
    for (const f of this.folders) {
      if (q && !f.name.toLowerCase().includes(q)) continue;
      // no request per folder: only the name says a .zarr is one (and not inside another)
      const zarr = formatOf(f.name, 'folder') === 'zarr' && !inZarr(this.loc?.prefix ?? '');
      out.push({ kind: 'dir', name: f.name, key: f.prefix, badge: zarr ? BADGE.zarr : '', fmt: zarr ? 'zarr' : '', openable: zarr, zarr, size: null, modified: '' });
    }
    for (const f of this.files) {
      if (q && !f.name.toLowerCase().includes(q)) continue;
      const fmt = inZarr(this.loc?.prefix ?? '') ? null : formatOf(f.name);
      // a plugin's type (sclab dev77 register_reader): its suffix as the badge, opened by URL as a .h5ad is
      const plug = fmt || inZarr(this.loc?.prefix ?? '') ? null : datasetReaders.of(f.name);
      out.push({
        kind: 'file',
        name: f.name,
        key: f.key,
        badge: fmt ? BADGE[fmt] : (plug?.suffix ?? ''),
        fmt: fmt ? PICKER_FMT[fmt] : plug ? 'plugin' : '',
        openable: !!fmt || !!plug,
        zarr: false,
        size: f.size,
        modified: f.modified.slice(0, 10),
      });
    }
    return out;
  }

  /** The bar at the top of an entered folder (not the bucket root, not inside a .zarr): 10x mtx files found in it. */
  get bar(): { kind: 'mtx' | 'maybe'; text: string; action: string } | null {
    const loc = this.loc;
    if (this.status !== 'listed' || !loc?.prefix || inZarr(loc.prefix)) return null;
    const d = detectMtx(this.files.map((f) => f.name));
    if (d.status === 'no') return null;
    return d.status === 'mtx' ? { kind: 'mtx', text: '10x mtx folder', action: 'Open' } : { kind: 'maybe', text: 'Maybe 10x mtx', action: 'Choose files' };
  }

  // ---------- selecting ----------

  /** "dir/" and the bucket as a source line: "s3.example.org/bucket/dir/". */
  private where(loc: S3Location, key: string): string {
    return objectUrl(loc, key).replace(/^https?:\/\//i, '').replace(/\/*$/, '/');
  }

  /** Open on a row: a file, or a .zarr folder (read in place). */
  select(row: Row) {
    const loc = this.loc;
    if (!loc || !row.openable || !row.fmt) return;
    const key = row.kind === 'dir' ? row.key.replace(/\/+$/, '') : row.key;
    const dir = key.slice(0, key.lastIndexOf('/') + 1);
    picker.setS3Object({ name: row.name, url: objectUrl(loc, key), where: this.where(loc, dir), fmt: row.fmt, size: row.size, dir: { ...loc, prefix: dir } });
  }

  /** Whether `row` is what the picker has selected. */
  isSelected(row: Row): boolean {
    const loc = this.loc;
    const o = picker.s3Object;
    if (!loc || !o || !row.openable) return false;
    return o.url === objectUrl(loc, row.kind === 'dir' ? row.key.replace(/\/+$/, '') : row.key);
  }

  /** The bar's button: this folder as one 10x mtx dataset. The rest of the listing is fetched first, so a role's
   *  file in a later page is there to pick. */
  async selectHere(): Promise<void> {
    const loc = this.loc;
    if (!loc || !this.bar) return;
    for (let i = 0; i < MAX_PAGES && this.next; i++) await this.loadMore();
    const where = this.where(loc, loc.prefix);
    const files = this.files.map((f) => ({ name: f.name, size: f.size, url: objectUrl(loc, f.key) }));
    const det = detectMtx(files.map((f) => f.name));
    if (det.status === 'no') return;
    const name = loc.prefix.split('/').filter(Boolean).pop() ?? loc.bucket;
    picker.setS3Mtx({ origin: 's3', name, where, s3: { ...loc }, files, det, picks: { ...det.roles }, expanded: false });
  }

  /** The bar's folder is what the picker has selected. */
  get hereSelected(): boolean {
    const loc = this.loc;
    return !!loc && !!picker.s3Mtx && picker.s3Mtx.where === this.where(loc, loc.prefix);
  }
}

export const s3 = new S3Browser();
