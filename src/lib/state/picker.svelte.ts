// Data picker (Picker.dc.html): the URL and Local file sources, URL checks, and the selected dataset.
// URL checks run in the page (no Python needed): scheme, suffix, then one HEAD request for Reachable and CORS (a .zarr:
// a GET of its consolidated metadata, zarr.json). A local .zarr is a folder: chosen with a folder input or dropped.
import type { DatasetSource } from '../backend';
import { fmtSize } from './clock.svelte';

export type SourceTab = 'url' | 'local';
export type CheckStatus = 'ok' | 'failed' | 'todo' | 'running';
export type Format = 'h5ad' | 'h5' | 'zarr';

export interface Check {
  name: string;
  st: CheckStatus;
  msg: string;
}

export const FMT_LONG: Record<Format, string> = { h5ad: 'AnnData .h5ad', h5: '10x .h5', zarr: 'Zarr store (v3)' };

/** Format from a file name or URL path. '' = not supported (yet). */
export function formatOf(path: string): Format | '' {
  if (/\.h5ad$/i.test(path)) return 'h5ad';
  if (/\.h5$/i.test(path)) return 'h5';
  if (/\.zarr\/?$/i.test(path)) return 'zarr';
  return '';
}

function suffixMsg(path: string): string {
  if (/\.gz$/i.test(path)) return 'Gzip files not supported · use .h5ad, .h5 or .zarr';
  return 'Unsupported suffix · use .h5ad, .h5 or .zarr';
}

/** A local .zarr folder: its files by path inside it. */
export interface PickedDir {
  name: string;
  files: { path: string; file: File }[];
  bytes: number;
}

/** A folder input's files (webkitRelativePath "pbmc.zarr/X/zarr.json"): the top folder and the paths inside it. */
export function dirFromInput(list: FileList | null | undefined): PickedDir | null {
  const all = [...(list ?? [])];
  if (!all.length) return null;
  const name = (all[0].webkitRelativePath || all[0].name).split('/')[0];
  const files = all.map((f) => ({ path: (f.webkitRelativePath || f.name).split('/').slice(1).join('/'), file: f })).filter((f) => f.path);
  return { name, files, bytes: files.reduce((s, f) => s + f.file.size, 0) };
}

/** A dropped folder (DataTransferItem.webkitGetAsEntry), read recursively. */
export async function dirFromEntry(root: FileSystemDirectoryEntry): Promise<PickedDir> {
  const files: { path: string; file: File }[] = [];
  const walk = async (dir: FileSystemDirectoryEntry, prefix: string) => {
    const reader = dir.createReader();
    for (;;) {
      // readEntries returns at most 100 at a time; an empty batch ends the folder
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) {
        if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, `${prefix}${e.name}/`);
        else files.push({ path: `${prefix}${e.name}`, file: await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)) });
      }
    }
  };
  await walk(root, '');
  return { name: root.name, files, bytes: files.reduce((s, f) => s + f.file.size, 0) };
}

interface UrlParts {
  ok: boolean;
  path: string;
  host: string;
  name: string;
  fmt: Format | '';
  checks: Check[];
}

/** Scheme and suffix, from the text alone. */
function parseUrl(text: string): UrlParts {
  const u = text.trim();
  const https = /^https:\/\//i.test(u);
  const http = /^http:\/\//i.test(u);
  // http:// works only when this page is itself served over http (local development)
  const httpOk = http && location.protocol === 'http:';
  const path = u.replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0];
  const fmt = formatOf(path);
  const checks: Check[] = [
    {
      name: 'Scheme',
      st: https || httpOk ? 'ok' : 'failed',
      msg: https
        ? 'Uses https://'
        : httpOk
          ? 'Uses http://'
          : http
            ? 'http:// blocked on an https page · use https://'
            : 'Not a URL · must start with https://',
    },
    { name: 'Suffix', st: fmt ? 'ok' : 'failed', msg: fmt ? FMT_LONG[fmt] : suffixMsg(path) },
  ];
  return {
    ok: (https || httpOk) && !!fmt,
    path,
    host: path.split('/')[0],
    name: decodeURIComponent(path.split('/').filter(Boolean).pop() ?? path),
    fmt,
    checks,
  };
}

interface Probe {
  url: string;
  reach: Check;
  cors: Check;
  size: string;
}

/** Delay before the automatic URL check, after the last keystroke. */
const AUTO_CHECK_MS = 600;

class Picker {
  tab = $state<SourceTab>('url');
  urlText = $state('');
  checking = $state(false);
  /** URL waiting for the automatic check */
  queued = $state('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  probe = $state<Probe | null>(null);
  file = $state.raw<File | null>(null);
  /** a local .zarr folder (instead of a file) */
  dir = $state.raw<PickedDir | null>(null);

  readonly parts = $derived(parseUrl(this.urlText));

  /** Checks shown under the URL field. Reachable and CORS wait for Check URL. */
  get checks(): Check[] {
    const p = this.parts;
    const probe = this.probe?.url === this.urlText.trim() ? this.probe : null;
    if (!p.ok) {
      const why = 'Fix the URL first';
      return [...p.checks, { name: 'Reachable', st: 'todo', msg: why }, { name: 'CORS', st: 'todo', msg: why }];
    }
    if (!probe) {
      const st: CheckStatus = this.busy ? 'running' : 'todo';
      const why = this.busy ? 'Checking' : 'Not checked';
      return [...p.checks, { name: 'Reachable', st, msg: why }, { name: 'CORS', st, msg: why }];
    }
    return [...p.checks, probe.reach, probe.cors];
  }

  /** A check is running or queued for the current URL. */
  get busy(): boolean {
    const url = this.urlText.trim();
    return this.checking || (!!url && this.queued === url);
  }

  /** The URL parses but has not been checked, and no check is coming. */
  get unchecked(): boolean {
    return this.parts.ok && !this.busy && this.probe?.url !== this.urlText.trim();
  }

  /** Called on every URL edit: check a well-formed URL shortly after typing stops. */
  autoCheck() {
    clearTimeout(this.timer);
    const url = this.urlText.trim();
    if (!this.parts.ok || this.probe?.url === url) {
      this.queued = '';
      return;
    }
    this.queued = url;
    this.timer = setTimeout(() => {
      if (this.urlText.trim() === url) this.checkUrl();
    }, AUTO_CHECK_MS);
  }

  get urlOk(): boolean {
    return this.checks.every((c) => c.st === 'ok');
  }

  get urlSize(): string {
    return this.probe?.url === this.urlText.trim() ? this.probe.size : '';
  }

  /** One request: HEAD (GET of the first byte if HEAD is not allowed). A .zarr: GET of its zarr.json (consolidated
   *  metadata, what opening it reads first); its size is not reported (many files). */
  async checkUrl() {
    const url = this.urlText.trim();
    clearTimeout(this.timer);
    this.queued = '';
    if (!this.parts.ok || this.checking) return;
    this.checking = true;
    this.probe = null;
    try {
      if (this.parts.fmt === 'zarr') {
        const meta = `${url.split(/[?#]/)[0].replace(/\/+$/, '')}/zarr.json`;
        const res = await fetch(meta, { cache: 'no-store' });
        const consolidated = res.ok && !!((await res.json().catch(() => null)) as { consolidated_metadata?: unknown } | null)?.consolidated_metadata;
        this.probe = {
          url,
          reach: res.ok
            ? consolidated
              ? { name: 'Reachable', st: 'ok', msg: 'Zarr consolidated metadata found' }
              : { name: 'Reachable', st: 'failed', msg: 'No consolidated metadata · write with sclab.io.write_web_zarr' }
            : { name: 'Reachable', st: 'failed', msg: `${res.status} ${res.statusText || 'Error'} · zarr.json` },
          cors: res.ok ? { name: 'CORS', st: 'ok', msg: 'Origin allowed' } : { name: 'CORS', st: 'todo', msg: 'Not checked · no file returned' },
          size: res.ok ? 'Not reported · many files' : '',
        };
        return;
      }
      let res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (res.status === 405 || res.status === 501) res = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
      const len = Number(res.headers.get('Content-Range')?.split('/')[1] ?? res.headers.get('Content-Length'));
      if (res.ok) {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'ok', msg: `${res.status} ${res.statusText || 'OK'}` },
          cors: { name: 'CORS', st: 'ok', msg: 'Origin allowed' },
          size: len > 0 ? `${fmtSize(len)} (Content-Length)` : 'Not reported',
        };
      } else {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'failed', msg: `${res.status} ${res.statusText || 'Error'}` },
          cors: { name: 'CORS', st: 'todo', msg: 'Not checked · no file returned' },
          size: '',
        };
      }
    } catch {
      // fetch hides why: a CORS block and an unreachable host look the same
      this.probe = {
        url,
        reach: { name: 'Reachable', st: 'todo', msg: 'Unknown · browser hides the reason' },
        cors: {
          name: 'CORS',
          st: 'failed',
          msg: 'Blocked or no answer · server must allow this site (CORS)',
        },
        size: '',
      };
    } finally {
      this.checking = false;
    }
  }

  setFile(f: File | null) {
    this.file = f;
    this.dir = null;
  }

  setDir(d: PickedDir | null) {
    this.dir = d;
    this.file = null;
  }

  /** The dataset that Continue opens, from the current tab. A file named .zarr is not a store (a folder is). */
  get source(): DatasetSource | null {
    if (this.tab === 'url') return this.urlOk ? { kind: 'url', url: this.urlText.trim(), name: this.parts.name } : null;
    if (this.dir) return formatOf(this.dir.name) === 'zarr' && this.dir.files.length ? { kind: 'dir', name: this.dir.name, files: this.dir.files } : null;
    const fmt = this.file ? formatOf(this.file.name) : '';
    return this.file && fmt && fmt !== 'zarr' ? { kind: 'file', file: this.file } : null;
  }
}

export const picker = new Picker();
