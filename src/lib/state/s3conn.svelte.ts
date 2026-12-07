// S3 connections (Settings > Storage): the buckets the app knows, public or with credentials. A bucket you open in the
// picker or the table browser joins the list; Settings adds, edits and removes them; the Connect to S3 dialog adds one
// with credentials. Saved in the browser (localStorage `sclab.s3.buckets`); the first time, the picker's recent buckets
// seed it. The pure list operations are in storage/s3conn.ts.
//
// Credentials: the access key ID, region and what the key may do are not secret and are saved with the list, so a
// connection kept for the session only comes back after a reload as "Reconnect · credentials not kept". The secret
// (and a session token) live in memory; only "Remember on this device" also writes them to localStorage
// (`sclab.s3.secrets`, the dialog warns). They go to the page's fetch hook and the worker's (storage/s3auth.ts), never
// to Python, History, logs or error messages.
import { runtime } from './runtime.svelte';
import { addBucket, bucketId, findConn, removeBucket, touch, withAuth, type AuthMeta, type Connection } from '../storage/s3conn';
import type { S3Location } from '../storage/s3';
import { installSigner, type S3Auth } from '../storage/s3auth';

const KEY = 'sclab.s3.buckets';
const RECENT_KEY = 'sclab.s3.recent';
const SECRETS_KEY = 'sclab.s3.secrets';

/** A connection's secret part. */
export interface Secret {
  secretAccessKey: string;
  sessionToken?: string;
}

const validAuth = (a: Partial<AuthMeta> | undefined): boolean =>
  !a || (typeof a.keyId === 'string' && !!a.keyId && typeof a.region === 'string' && (a.access === 'rw' || a.access === 'ro'));

const valid = (c: Partial<Connection> | null): c is Connection =>
  !!c && !!c.endpoint && !!c.bucket && (c.style === 'path' || c.style === 'virtual') && typeof c.at === 'number' && validAuth(c.auth);

function read(key: string): unknown[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function load(): Connection[] {
  const own = read(KEY);
  if (own) return own.filter((c) => valid(c as Connection)) as Connection[];
  // first run: the buckets of the picker's recent list (newest first there), once each
  let list: Connection[] = [];
  for (const r of [...(read(RECENT_KEY) ?? [])].reverse() as Connection[]) if (valid(r)) list = touch(list, r, r.at);
  return list;
}

/** Remembered secrets, by bucket id, for the remembered connections of `list` only. */
function loadSecrets(list: Connection[]): Record<string, Secret> {
  try {
    const v = JSON.parse(localStorage.getItem(SECRETS_KEY) ?? '{}') as Record<string, Secret>;
    const out: Record<string, Secret> = {};
    for (const c of list) {
      const s = v?.[bucketId(c)];
      if (c.auth?.remember && s && typeof s.secretAccessKey === 'string' && s.secretAccessKey) out[bucketId(c)] = { secretAccessKey: s.secretAccessKey, ...(s.sessionToken ? { sessionToken: s.sessionToken } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

/** Exported for tests (a page reload: a new instance reads what was saved). */
export class S3Connections {
  /** most recently used first */
  list = $state.raw<Connection[]>(load());
  /** secrets by bucket id (session and remembered) */
  private secrets = $state.raw<Record<string, Secret>>({});

  constructor() {
    this.secrets = loadSecrets(this.list);
  }

  /** The credentialed connections usable now (their secret is here), as the signer takes them. */
  readonly auths: S3Auth[] = $derived(
    this.list.flatMap((c) => {
      const s = c.auth ? this.secrets[bucketId(c)] : undefined;
      if (!c.auth || !s) return [];
      return [{ endpoint: c.endpoint, bucket: c.bucket, style: c.style, region: c.auth.region, credentials: { accessKeyId: c.auth.keyId, ...s } }];
    }),
  );

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.list));
    } catch {
      // storage off: the list lasts the session
    }
  }

  /** Remembered secrets go to local storage; anything else is removed from it. */
  private saveSecrets() {
    const keep: Record<string, Secret> = {};
    for (const c of this.list) {
      const id = bucketId(c);
      if (c.auth?.remember && this.secrets[id]) keep[id] = this.secrets[id];
    }
    try {
      if (Object.keys(keep).length) localStorage.setItem(SECRETS_KEY, JSON.stringify(keep));
      else localStorage.removeItem(SECRETS_KEY);
    } catch {
      // storage off: remembered for the session only
    }
  }

  /** The worker signs its own requests (h5ad downloads, Zarr reads, uploads): it gets the same credentials. */
  private sync() {
    runtime.backend.setS3Auth($state.snapshot(this.auths) as S3Auth[]);
  }

  /** A bucket was opened or used: first in the list, joining it if it is new. */
  touch(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>) {
    this.list = touch(this.list, loc, Date.now());
    this.save();
  }

  /** Add bucket: returns the reason it was not added ("Already in the list"), '' when it was. */
  add(input: string, endpoint: string): string {
    const r = addBucket(this.list, input, endpoint, Date.now());
    if ('error' in r) return r.error;
    this.list = r.list;
    this.save();
    return '';
  }

  /** Remove: the bucket and its credentials (the bucket itself is untouched; opening it again adds it back). */
  remove(c: Pick<Connection, 'endpoint' | 'bucket'>) {
    const had = findConn(this.list, c);
    this.list = removeBucket(this.list, c);
    if (had?.auth) {
      const { [bucketId(had)]: _gone, ...rest } = this.secrets;
      this.secrets = rest;
      this.saveSecrets();
      this.sync();
    }
    this.save();
  }

  /** Connect, Edit or Reconnect succeeded (the dialog tested it): the connection with its credentials. `secret` null:
   *  Edit left the secret empty, the one kept is used (and its session token, unless a new one was given). */
  connect(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>, meta: AuthMeta, secret: Secret | null) {
    const old = findConn(this.list, loc);
    const id = bucketId(loc);
    const kept = old ? this.secrets[bucketId(old)] : undefined;
    const s: Secret | undefined = secret ?? kept;
    if (!s) return;
    if (old && bucketId(old) !== id) {
      const { [bucketId(old)]: _gone, ...rest } = this.secrets;
      this.secrets = rest;
    }
    this.list = withAuth(this.list, loc, meta, Date.now());
    this.secrets = { ...this.secrets, [id]: s };
    this.save();
    this.saveSecrets();
    this.sync();
  }

  /** The kept secret of a connection (Test connection while editing with the secret field left empty). */
  secretOf(c: Pick<Connection, 'endpoint' | 'bucket'>): Secret | null {
    const k = findConn(this.list, c);
    return (k && this.secrets[bucketId(k)]) || null;
  }

  /** The connection for a bucket, if any. */
  find(loc: Pick<S3Location, 'endpoint' | 'bucket'>): Connection | undefined {
    return findConn(this.list, loc);
  }

  /** A credentialed connection whose secret is gone (kept for the session only, then a reload). */
  isLost(loc: Pick<S3Location, 'endpoint' | 'bucket'>): boolean {
    const c = findConn(this.list, loc);
    return !!c?.auth && !this.secrets[bucketId(c)];
  }

  /** The connection can be saved to: credentials here, and the test found it writable. */
  writable(c: Connection): boolean {
    return c.auth?.access === 'rw' && !!this.secrets[bucketId(c)];
  }

  /** Every secret and session token known now (redaction of text that leaves the app). */
  get secretValues(): string[] {
    return Object.values(this.secrets).flatMap((s) => [s.secretAccessKey, s.sessionToken ?? '']).filter(Boolean);
  }

  /** After the worker restarts (Stop): it gets the credentials again. */
  resync() {
    this.sync();
  }
}

export const s3conn = new S3Connections();

// The page's own requests to credentialed buckets (listings, the URL check, 10x mtx header reads) are signed here; the
// worker signs its own with the copy sync() sends it.
if (typeof globalThis.fetch === 'function') installSigner(globalThis, () => s3conn.auths);
// a remembered connection's credentials reach the worker as soon as it boots
s3conn.resync();
