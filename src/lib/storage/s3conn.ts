// The buckets the app knows ("S3 connections" in Settings > Storage) and the table browser's choices, as plain functions
// on lists: no DOM, no runes, so node tests run them. state/s3conn.svelte.ts keeps the list and saves it.
import { parseBucket, type S3Location, type S3Style } from './s3';
import type { Access } from './s3auth';

/** What the app keeps of a credentialed connection besides the secret: none of it is secret (the key ID and region are
 *  not), so it is saved for every connection, and a session-only one reads "Reconnect · credentials not kept" after a
 *  reload. `access` comes from the connection test; `remember`: the secret is in this browser's local storage; `token`:
 *  temporary credentials (a session token was given). */
export interface AuthMeta {
  keyId: string;
  region: string;
  access: Access;
  remember: boolean;
  token: boolean;
}

/** A bucket the user opened or added. `endpoint` and `style` are what `listFolder` needs; the prefix of a listing is not
 *  part of a connection (a bucket is). `at` (ms since epoch) is the last time it was used. `auth`: a connection with
 *  credentials (the secret is kept apart: state/s3conn.svelte.ts). */
export interface Connection {
  endpoint: string;
  bucket: string;
  style: S3Style;
  at: number;
  auth?: AuthMeta;
}

/** What the Attach Metadata table field takes: csv, tsv, txt, gz (a compressed table), xlsx. */
export const TABLE_FILE = /\.(csv|tsv|txt|gz|xlsx)$/i;
export const isTableFile = (name: string): boolean => TABLE_FILE.test(name);

const AWS_HOST = /(^|\.)amazonaws\.com(\.cn)?$/i;

/** The host a bucket is served from, as the lists show it: a virtual-hosted endpoint carries the bucket in its host
 *  (`bucket.s3.amazonaws.com`), so the bucket is cut off (`s3.amazonaws.com`). */
export function endpointHost(endpoint: string, bucket: string): string {
  let host = endpoint;
  try {
    host = new URL(endpoint).host;
  } catch {
    // keep as typed
  }
  return host.startsWith(`${bucket}.`) ? host.slice(bucket.length + 1) : host;
}

/** Same bucket: AWS buckets are told apart by name only (the region in the host changes after a redirect); any other
 *  server by name and host. */
export function sameBucket(a: { endpoint: string; bucket: string }, b: { endpoint: string; bucket: string }): boolean {
  if (a.bucket !== b.bucket) return false;
  const ha = endpointHost(a.endpoint, a.bucket);
  const hb = endpointHost(b.endpoint, b.bucket);
  return (AWS_HOST.test(ha) && AWS_HOST.test(hb)) || ha === hb;
}

/** A stable id for the Bucket select's value: the name, and the host unless it is AWS (any region). */
export function bucketId(c: { endpoint: string; bucket: string }): string {
  const host = endpointHost(c.endpoint, c.bucket);
  return `${c.bucket}@${AWS_HOST.test(host) ? 'aws' : host}`;
}

/** The Bucket select's option: the name, and the host after it unless it is AWS ("sclab-public · s3.example.org"). */
export function connLabel(c: { endpoint: string; bucket: string }): string {
  const host = endpointHost(c.endpoint, c.bucket);
  return AWS_HOST.test(host) ? c.bucket : `${c.bucket} · ${host}`;
}

/** The bucket just used (or opened) goes first, with its newest location (a redirect may have moved its region). Its
 *  credentials stay with it. */
export function touch(list: Connection[], loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>, at: number): Connection[] {
  const auth = list.find((c) => sameBucket(c, loc))?.auth;
  return [{ endpoint: loc.endpoint, bucket: loc.bucket, style: loc.style, at, ...(auth ? { auth } : {}) }, ...list.filter((c) => !sameBucket(c, loc))];
}

/** A connection with credentials, new or replacing the one for the same bucket (Connect, Edit, Reconnect). An edited
 *  connection keeps its place and its last use; a new one goes first. */
export function withAuth(list: Connection[], loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>, auth: AuthMeta, at: number): Connection[] {
  const i = list.findIndex((c) => sameBucket(c, loc));
  const conn: Connection = { endpoint: loc.endpoint, bucket: loc.bucket, style: loc.style, at: i >= 0 ? list[i].at : at, auth };
  if (i < 0) return [conn, ...list];
  return list.map((c, j) => (j === i ? conn : c));
}

/** The connection for a bucket, if the app knows it. */
export function findConn(list: Connection[], loc: Pick<S3Location, 'endpoint' | 'bucket'>): Connection | undefined {
  return list.find((c) => sameBucket(c, loc));
}

/** Settings > Storage > Add bucket: `input` is `s3://bucket/prefix`, a name or a URL (the prefix is dropped), `endpoint`
 *  the S3-compatible server when its disclosure is open. Fails with a terse reason, "Already in the list" among them. */
export function addBucket(list: Connection[], input: string, endpoint: string, at: number): { list: Connection[] } | { error: string } {
  const loc = parseBucket(input, endpoint.trim() || undefined);
  if (typeof loc === 'string') return { error: loc };
  if (list.some((c) => sameBucket(c, loc))) return { error: 'Already in the list' };
  return { list: touch(list, loc, at) };
}

export function removeBucket(list: Connection[], c: Pick<Connection, 'endpoint' | 'bucket'>): Connection[] {
  return list.filter((x) => !sameBucket(x, c));
}

/** The most recently used one (the list's order is not trusted: it may come from storage). */
export function newest(list: Connection[]): Connection | null {
  let best: Connection | null = null;
  for (const c of list) if (!best || c.at > best.at) best = c;
  return best;
}

/** Where the table browser opens: the folder the open dataset came from when it came from S3 (`origin`), else the root
 *  of the most recently used bucket, else the Other bucket form. */
export type StartPlace = { kind: 'dataset'; loc: S3Location } | { kind: 'bucket'; conn: Connection } | { kind: 'other' };
export function startPlace(origin: S3Location | null, list: Connection[]): StartPlace {
  if (origin) return { kind: 'dataset', loc: origin };
  const conn = newest(list);
  return conn ? { kind: 'bucket', conn } : { kind: 'other' };
}

/** Whether a listing is the dataset's folder (the "Dataset folder" tag): same bucket, same folder. */
export function atFolder(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'prefix'> | null, origin: S3Location | null): boolean {
  return !!loc && !!origin && sameBucket(loc, origin) && loc.prefix === origin.prefix;
}

/** A row of the table browser: a folder, or a file (a table file selectable, any other greyed out). */
export interface TableRow {
  kind: 'dir' | 'file';
  name: string;
  /** a folder's prefix (ends in `/`), a file's key */
  key: string;
  /** a folder, or a table file */
  live: boolean;
  size: number | null;
  /** `YYYY-MM-DD`, '' if unknown */
  modified: string;
}

/** Rows of a listing as the table browser shows them: folders first, then files, narrowed by the filter text.
 *  `hasLive`: the folder holds something to open or select (before the filter). */
export function tableRows(
  folders: { name: string; prefix: string }[],
  files: { name: string; key: string; size: number | null; modified: string }[],
  q: string,
  /** the files that can be picked (the others listed greyed out): table files unless given */
  accept: (name: string) => boolean = isTableFile,
): { rows: TableRow[]; hasLive: boolean } {
  const f = q.trim().toLowerCase();
  const all: TableRow[] = [
    ...folders.map((d) => ({ kind: 'dir' as const, name: d.name, key: d.prefix, live: true, size: null, modified: '' })),
    ...files.map((x) => ({ kind: 'file' as const, name: x.name, key: x.key, live: accept(x.name), size: x.size, modified: x.modified.slice(0, 10) })),
  ];
  return { rows: f ? all.filter((r) => r.name.toLowerCase().includes(f)) : all, hasLive: all.some((r) => r.live) };
}
