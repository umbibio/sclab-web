// S3 connections (Settings > Storage): the buckets the app lists in the Attach Metadata table browser. A bucket you
// open in the picker or the table browser joins the list; Settings adds and removes them by hand. Public buckets
// only for now (no keys stored). Saved in the browser (localStorage `sclab.s3.buckets`); the first time, the picker's
// recent buckets seed it. The pure list operations are in storage/s3conn.ts.
import { addBucket, removeBucket, touch, type Connection } from '../storage/s3conn';
import type { S3Location } from '../storage/s3';

const KEY = 'sclab.s3.buckets';
const RECENT_KEY = 'sclab.s3.recent';

const valid = (c: Partial<Connection> | null): c is Connection =>
  !!c && !!c.endpoint && !!c.bucket && (c.style === 'path' || c.style === 'virtual') && typeof c.at === 'number';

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

class S3Connections {
  /** most recently used first */
  list = $state.raw<Connection[]>(load());

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.list));
    } catch {
      // storage off: the list lasts the session
    }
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

  /** Remove: at once, no confirm (the bucket itself is untouched; opening it again adds it back). */
  remove(c: Connection) {
    this.list = removeBucket(this.list, c);
    this.save();
  }
}

export const s3conn = new S3Connections();
