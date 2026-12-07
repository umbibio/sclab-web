// The Connect to S3 dialog (S3Connect.dc.html): one at a time, opened from the picker's S3 tab, Browse S3, Settings >
// Storage, the Export dialog and a failed upload's Reconnect. Three modes: new ("Connect to S3"), edit (a stored
// connection, prefilled; the secret is never shown and may stay empty to keep it) and reconnect (a session-only connection
// after a reload: "Reconnect to <bucket>", only the secret to type). Connect runs the test; a result that can read
// connects (read only too) and closes, anything else stays open with its line. The form's secret lives here only while
// the dialog is open and goes to the connection store (state/s3conn.svelte.ts), nowhere else.
import { parseBucket, type S3Location } from '../storage/s3';
import { TEST_TEXT, testConnection, testKind, type Access, type Credentials, type TestOutcome } from '../storage/s3auth';
import { endpointHost, sameBucket, type Connection } from '../storage/s3conn';
import { s3conn } from './s3conn.svelte';
import { toasts } from './toasts.svelte';

export type ConnectMode = 'new' | 'edit' | 'reconnect';

/** What opens the dialog: the mode, a connection to edit or reconnect (prefills the form), and what follows a connect. */
export interface ConnectRequest {
  mode: ConnectMode;
  conn?: Connection;
  /** connected (the location typed, prefix included, and what the key may do) */
  done?: (loc: S3Location, access: Access) => void;
}

const AWS_HOST = /(^|\.)amazonaws\.com(\.cn)?$/i;

/** The Endpoint field for a connection: '' for AWS (the default), else its origin (path style) or the host the
 *  virtual-hosted endpoint is under. */
function endpointField(c: Pick<Connection, 'endpoint' | 'bucket' | 'style'>): string {
  const host = endpointHost(c.endpoint, c.bucket);
  if (AWS_HOST.test(host)) return '';
  if (c.style === 'path') return c.endpoint;
  try {
    return `${new URL(c.endpoint).protocol}//${host}`;
  } catch {
    return host;
  }
}

/** The form. Any edit drops a stale test result. */
export class ConnectForm {
  readonly mode: ConnectMode;
  readonly conn: Connection | undefined;
  bucket = $state('');
  epOpen = $state(false);
  endpoint = $state('');
  region = $state('');
  keyId = $state('');
  secret = $state('');
  showSecret = $state(false);
  tokOpen = $state(false);
  token = $state('');
  remember = $state(false);
  /** '' none, 'running', or the last test's outcome; `parse`: the bucket or endpoint isn't one (its reason in `parseError`) */
  test = $state<'' | 'running' | TestOutcome | 'parse'>('');
  parseError = $state('');
  /** Connect pressed: the running test connects when it can */
  connecting = $state(false);
  private seq = 0;

  constructor(req: ConnectRequest) {
    this.mode = req.mode;
    this.conn = req.conn;
    const c = req.conn;
    if (c) {
      this.bucket = `s3://${c.bucket}`;
      this.endpoint = endpointField(c);
      this.epOpen = !!this.endpoint;
      this.region = c.auth?.region ?? '';
      this.keyId = c.auth?.keyId ?? '';
      this.remember = !!c.auth?.remember;
      // reconnect: the token field opens (empty) when one was used
      this.tokOpen = req.mode === 'reconnect' && !!c.auth?.token;
    }
  }

  get title(): string {
    if (this.mode !== 'reconnect') return 'Connect to S3';
    const loc = this.location();
    return `Reconnect to ${typeof loc === 'string' ? 'bucket' : loc.bucket}`;
  }

  /** The bucket (and prefix) typed, on the endpoint typed; or why not. */
  location(): S3Location | string {
    const ep = this.epOpen ? this.endpoint.trim() : '';
    return parseBucket(this.bucket.trim(), ep || undefined);
  }

  /** Edit may leave the secret empty: the stored one is used. */
  private credentials(): Credentials | null {
    const keyId = this.keyId.trim();
    if (!keyId) return null;
    if (this.secret) return { accessKeyId: keyId, secretAccessKey: this.secret, ...(this.token.trim() ? { sessionToken: this.token.trim() } : {}) };
    const kept = this.mode === 'edit' && this.conn ? s3conn.secretOf(this.conn) : null;
    if (!kept) return null;
    const token = this.token.trim() || kept.sessionToken;
    return { accessKeyId: keyId, secretAccessKey: kept.secretAccessKey, ...(token ? { sessionToken: token } : {}) };
  }

  get canTest(): boolean {
    return !!this.bucket.trim() && this.test !== 'running';
  }

  /** Bucket, key and secret filled (edit: the secret may stay empty). */
  get canConnect(): boolean {
    return !!this.bucket.trim() && !!this.keyId.trim() && (!!this.secret || this.mode === 'edit') && this.test !== 'running';
  }

  /** The result line: text and kind (ok, warn, danger); null when there is none. */
  get result(): { text: string; kind: 'ok' | 'warn' | 'danger' } | null {
    if (!this.test || this.test === 'running') return null;
    if (this.test === 'parse') return { text: this.parseError, kind: 'danger' };
    return { text: TEST_TEXT[this.test], kind: testKind(this.test) };
  }

  /** A field changed: the result no longer applies (a running test is dropped). */
  edited() {
    if (this.test === 'running') this.seq++;
    this.test = '';
    this.connecting = false;
  }

  /** Test connection; with `connect`, a test that can read stores the connection and returns it. */
  async run(connect = false): Promise<{ loc: S3Location; access: Access } | null> {
    const loc = this.location();
    if (typeof loc === 'string') {
      this.parseError = loc;
      this.test = 'parse';
      return null;
    }
    const creds = this.credentials();
    if (!creds) {
      // nothing to sign with yet: Test needs a key and a secret too
      this.test = 'badkey';
      return null;
    }
    const n = ++this.seq;
    this.test = 'running';
    this.connecting = connect;
    let r;
    try {
      r = await testConnection(loc, creds, this.region);
    } catch {
      r = { ok: false as const, outcome: 'other' as const };
    }
    if (n !== this.seq) return null; // edited meanwhile
    this.connecting = false;
    this.test = r.outcome;
    if (!connect || !r.ok) return null;
    const meta = { keyId: creds.accessKeyId, region: this.region.trim() || r.region, access: r.access, remember: this.remember, token: !!creds.sessionToken };
    const secret = { secretAccessKey: creds.secretAccessKey, ...(creds.sessionToken ? { sessionToken: creds.sessionToken } : {}) };
    const old = this.conn;
    s3conn.connect(loc, meta, secret);
    // edited to another bucket: the old entry goes (its credentials moved to the new one)
    if (old && !sameBucket(old, loc)) s3conn.remove(old);
    return { loc, access: r.access };
  }
}

class S3ConnectDialog {
  /** the open dialog's form; null when closed */
  form = $state<ConnectForm | null>(null);
  private req: ConnectRequest | null = null;

  open(req: ConnectRequest) {
    this.req = req;
    this.form = new ConnectForm(req);
  }

  /** Reconnect a connection whose secret is gone (or whose credentials stopped working). */
  reconnect(conn: Connection, done?: ConnectRequest['done']) {
    this.open({ mode: 'reconnect', conn, done });
  }

  close() {
    this.form = null;
    this.req = null;
  }

  async connect() {
    const f = this.form;
    const req = this.req;
    if (!f || !req || !f.canConnect) return;
    const got = await f.run(true);
    if (!got || this.form !== f) return;
    this.close();
    toasts.push('success', `Connected to ${got.loc.bucket}${got.access === 'ro' ? ' · read only' : ''}`);
    req.done?.(got.loc, got.access);
  }
}

export const s3connect = new S3ConnectDialog();
