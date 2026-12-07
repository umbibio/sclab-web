// What a bucket browser has in common: the listing of one folder at a time (first page, Load more, breadcrumbs, the
// filter text) and the panel an error or an empty bucket gets. The picker's S3 tab (s3.svelte.ts) and the Attach
// Metadata table browser (tablebrowser.svelte.ts) build on it; each decides what its rows are and what a click does.
// A credentialed bucket whose secret is gone (kept for the session only, then a reload) isn't listed: its status is
// `reconnect` ("Credentials not kept" and Reconnect); credentials S3 refuses get the connection test's line and Reconnect.
import { listFolder, type S3Error, type S3File, type S3Folder, type S3ListResult, type S3Location } from '../storage/s3';
import { outcomeOf, TEST_TEXT } from '../storage/s3auth';
import { s3conn } from './s3conn.svelte';
import { s3connect } from './s3connect.svelte';

export type S3Status = 'idle' | 'listing' | 'listed' | 'error' | 'reconnect';

/** The panel a failed listing shows: icon, title, a line under it, and whether single objects may still open
 *  (the picker offers "Paste an object URL" then). Null for an error with nothing special to say. */
export interface ErrorPanel {
  icon: 'lock' | 'search-x' | 'circle-x';
  title: string;
  sub: string;
  paste: boolean;
  /** the Reconnect button (credentials gone, or refused) */
  reconnect?: boolean;
}

/** The panel of a credentialed bucket whose secret was not kept. */
export const RECONNECT_PANEL: ErrorPanel = { icon: 'lock', title: 'Credentials not kept', sub: '', paste: false, reconnect: true };

/** S3 refused the credentials themselves: wrong key or secret, expired, a clock off. */
const CRED_OUTCOMES = new Set(['badkey', 'expired', 'skew']);

export function errorPanel(err: S3Error, loc: S3Location | null): ErrorPanel {
  const cred = loc && s3conn.find(loc)?.auth ? outcomeOf(err.status ?? 0, err.code, err.detail) : null;
  if (cred && CRED_OUTCOMES.has(cred)) return { icon: 'lock', title: TEST_TEXT[cred], sub: err.code ?? '', paste: false, reconnect: true };
  if (err.kind === 'cors' || err.kind === 'denied') {
    return {
      icon: 'lock',
      title: "Can't list · bucket doesn't allow this site",
      sub:
        err.kind === 'denied'
          ? `Listing denied (${err.status ?? 403}${err.code ? ` ${err.code}` : ''}) · single objects may still open`
          : 'No CORS access for this site · the bucket owner can allow it',
      paste: true,
    };
  }
  if (err.kind === 'not-found') {
    const host = loc ? new URL(loc.endpoint).host : '';
    return { icon: 'search-x', title: 'Bucket not found · check the name and endpoint', sub: `${err.code ?? 'NoSuchBucket'} · ${loc?.bucket ?? ''} at ${host}`, paste: false };
  }
  return { icon: 'circle-x', title: err.message, sub: err.detail ?? '', paste: false };
}

export class S3Listing {
  /** the location that answered (it differs from the one asked after a region redirect) */
  loc = $state.raw<S3Location | null>(null);
  status = $state<S3Status>('idle');
  error = $state.raw<S3Error | null>(null);
  folders = $state.raw<S3Folder[]>([]);
  files = $state.raw<S3File[]>([]);
  /** continuation token while more remain in the folder */
  next = $state<string | null>(null);
  loadingMore = $state(false);
  /** the Filter field: narrows the rows loaded so far */
  q = $state('');
  private abort: AbortController | null = null;

  /** List `loc`'s folder (the first page), replacing what is shown. Resolves with the answer, or null when a newer
   *  listing took over before this one came back. */
  protected async fetchFolder(loc: S3Location): Promise<S3ListResult | null> {
    this.abort?.abort();
    const ac = (this.abort = new AbortController());
    this.status = 'listing';
    this.error = null;
    this.q = '';
    this.next = null;
    this.loc = loc;
    if (s3conn.isLost(loc)) {
      this.folders = [];
      this.files = [];
      this.status = 'reconnect';
      return null;
    }
    let res: S3ListResult;
    try {
      res = await listFolder(loc, { signal: ac.signal });
    } catch {
      return null; // aborted by a newer listing
    }
    if (ac.signal.aborted) return null;
    if (res.ok) {
      this.loc = res.loc;
      this.folders = res.folders;
      this.files = res.files;
      this.next = res.next;
      this.status = 'listed';
    } else {
      this.folders = [];
      this.files = [];
      this.error = res.error;
      this.status = 'error';
    }
    return res;
  }

  /** Nothing listed: back to idle (an aborted listing stays quiet). */
  protected reset() {
    this.abort?.abort();
    this.loc = null;
    this.status = 'idle';
    this.error = null;
    this.folders = [];
    this.files = [];
    this.next = null;
    this.q = '';
  }

  /** List the folder shown again (after Reconnect). */
  retry() {
    if (this.loc) void this.fetchFolder(this.loc);
  }

  /** Reconnect: the Connect dialog for this bucket (only the secret to type when the connection is known); connected,
   *  the folder lists again. */
  reconnect() {
    const loc = this.loc;
    if (!loc) return;
    const conn = s3conn.find(loc) ?? { endpoint: loc.endpoint, bucket: loc.bucket, style: loc.style, at: Date.now() };
    s3connect.open({ mode: conn.auth ? 'reconnect' : 'new', conn, done: () => this.retry() });
  }

  /** Into a folder of this listing, or up to a breadcrumb. */
  go(prefix: string) {
    if (this.loc) void this.fetchFolder({ ...this.loc, prefix });
  }

  /** "Load more": the next page of the folder, added to the rows. */
  async loadMore(): Promise<void> {
    if (!this.loc || !this.next || this.loadingMore) return;
    this.loadingMore = true;
    try {
      const res = await listFolder(this.loc, { token: this.next, signal: this.abort?.signal });
      if (res.ok) {
        this.folders = [...this.folders, ...res.folders];
        this.files = [...this.files, ...res.files];
        this.next = res.next;
      }
    } catch {
      // aborted
    } finally {
      this.loadingMore = false;
    }
  }

  /** Folder prefix as breadcrumb parts: [bucket, dir, dir]. */
  get crumbs(): { label: string; prefix: string }[] {
    const loc = this.loc;
    if (!loc) return [];
    const segs = loc.prefix.split('/').filter(Boolean);
    return [{ label: loc.bucket, prefix: '' }, ...segs.map((s, i) => ({ label: s, prefix: segs.slice(0, i + 1).join('/') + '/' }))];
  }

  /** Items loaded so far (folders and files). */
  get loaded(): number {
    return this.folders.length + this.files.length;
  }
}
