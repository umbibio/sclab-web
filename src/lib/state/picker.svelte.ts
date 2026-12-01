// Data picker (Picker.dc.html): the URL and Local file sources, URL checks, and the selected dataset.
// URL checks run in the page (no Python needed): scheme, suffix, then one HEAD request for Reachable and CORS.
import type { DatasetSource } from '../backend';
import { fmtSize } from './clock.svelte';

export type SourceTab = 'url' | 'local';
export type CheckStatus = 'ok' | 'failed' | 'todo';
export type Format = 'h5ad' | 'h5';

export interface Check {
  name: string;
  st: CheckStatus;
  msg: string;
}

export const FMT_LONG: Record<Format, string> = { h5ad: 'AnnData .h5ad', h5: '10x .h5' };

/** Format from a file name or URL path. '' = not supported (yet). */
export function formatOf(path: string): Format | '' {
  if (/\.h5ad$/i.test(path)) return 'h5ad';
  if (/\.h5$/i.test(path)) return 'h5';
  return '';
}

function suffixMsg(path: string): string {
  if (/\.zarr\/?$/i.test(path)) return 'Zarr is not supported yet. Use .h5ad or .h5.';
  if (/\.gz$/i.test(path)) return 'Gzip-compressed files are not supported. Use .h5ad or .h5.';
  return 'Unsupported suffix. Use .h5ad or .h5.';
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
        ? 'Uses https://.'
        : httpOk
          ? 'Uses http://.'
          : http
            ? 'http:// blocked: this page is served over https. Use https://.'
            : 'Not a URL. Must start with https://.',
    },
    { name: 'Suffix', st: fmt ? 'ok' : 'failed', msg: fmt ? `${FMT_LONG[fmt]}.` : suffixMsg(path) },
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

class Picker {
  tab = $state<SourceTab>('url');
  urlText = $state('');
  checking = $state(false);
  probe = $state<Probe | null>(null);
  file = $state.raw<File | null>(null);

  readonly parts = $derived(parseUrl(this.urlText));

  /** Checks shown under the URL field. Reachable and CORS wait for Check URL. */
  get checks(): Check[] {
    const p = this.parts;
    const probe = this.probe?.url === this.urlText.trim() ? this.probe : null;
    if (!p.ok) {
      const why = 'Fix the URL first.';
      return [...p.checks, { name: 'Reachable', st: 'todo', msg: why }, { name: 'CORS', st: 'todo', msg: why }];
    }
    if (!probe) {
      const why = this.checking ? 'Checking…' : 'Not checked.';
      return [...p.checks, { name: 'Reachable', st: 'todo', msg: why }, { name: 'CORS', st: 'todo', msg: why }];
    }
    return [...p.checks, probe.reach, probe.cors];
  }

  get urlOk(): boolean {
    return this.checks.every((c) => c.st === 'ok');
  }

  get urlSize(): string {
    return this.probe?.url === this.urlText.trim() ? this.probe.size : '';
  }

  /** One request: HEAD (GET of the first byte if HEAD is not allowed). */
  async checkUrl() {
    const url = this.urlText.trim();
    if (!this.parts.ok || this.checking) return;
    this.checking = true;
    this.probe = null;
    try {
      let res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (res.status === 405 || res.status === 501) res = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
      const len = Number(res.headers.get('Content-Range')?.split('/')[1] ?? res.headers.get('Content-Length'));
      if (res.ok) {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'ok', msg: `${res.status} ${res.statusText || 'OK'}.` },
          cors: { name: 'CORS', st: 'ok', msg: 'Origin allowed.' },
          size: len > 0 ? `${fmtSize(len)} (Content-Length)` : 'Not reported',
        };
      } else {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'failed', msg: `${res.status} ${res.statusText || 'Error'}.` },
          cors: { name: 'CORS', st: 'todo', msg: 'Not checked: no file returned.' },
          size: '',
        };
      }
    } catch {
      // fetch hides why: a CORS block and an unreachable host look the same
      this.probe = {
        url,
        reach: { name: 'Reachable', st: 'todo', msg: 'Unknown: the browser does not say why the request failed.' },
        cors: {
          name: 'CORS',
          st: 'failed',
          msg: 'Request blocked or no answer. If the link opens in a new tab, the server owner must allow this origin.',
        },
        size: '',
      };
    } finally {
      this.checking = false;
    }
  }

  setFile(f: File | null) {
    this.file = f;
  }

  /** The dataset that Continue opens, from the current tab. */
  get source(): DatasetSource | null {
    if (this.tab === 'url') return this.urlOk ? { kind: 'url', url: this.urlText.trim(), name: this.parts.name } : null;
    return this.file && formatOf(this.file.name) ? { kind: 'file', file: this.file } : null;
  }
}

export const picker = new Picker();
