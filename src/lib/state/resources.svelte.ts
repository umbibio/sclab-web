// Files plugins offer for a File param (sclab dev76 `sclab.resources`; docs/contracts/sclab-dev76-ui.md §4): a
// "Built-in" section in the param's picker (ParamState / ParamSchema `resources`). Choosing one fetches it into sclab's
// cache once (`resources.get`: progress "1 of 3 MB", then cached: later picks are instant), and its path becomes the
// param's value. A run on it records `<prefix>_resource` (History: "markers = ScTypeDB full (built-in)") and sclab
// records its citation key (the Citations tab lists it after the run). The cache is the Python's: a new backend starts
// with what the backend says (`cached`).
import type { ResourceChoice } from '../backend';
import { FILES_TEXT } from '../files';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';

export type ResourceStatus = 'idle' | 'downloading' | 'cached' | 'error';

export interface ResourceState {
  status: ResourceStatus;
  /** bytes so far and the total (null: not known yet) while downloading */
  done: number;
  total: number | null;
  /** the download's error ("HTTP 404", "the download has sha256 …"), with status 'error' */
  error: string | null;
  /** the file in the backend's cache, once fetched */
  path: string | null;
}

const IDLE: ResourceState = { status: 'idle', done: 0, total: null, error: null, path: null };

class Resources {
  /** what this page fetched (or failed to) on the backend in use, by name */
  states = $state<Record<string, ResourceState>>({});
  private running = new Map<string, Promise<string | null>>();

  constructor() {
    runtime.onReady(() => this.reset());
  }

  /** The resource's state: this page's fetch, else the backend's word (`choice.cached`: downloaded before). */
  state(name: string, choice?: Pick<ResourceChoice, 'cached' | 'size'> | null): ResourceState {
    const s = this.states[name];
    if (s) return s;
    return choice?.cached ? { ...IDLE, status: 'cached', total: choice.size ?? null } : { ...IDLE, total: choice?.size ?? null };
  }

  /** "Downloading ScTypeDB full · 1 of 3 MB" while it downloads, "Can't download ScTypeDB full · HTTP 404" after a
   *  failure, else null. `label`: the name the UI shows. */
  line(name: string, label = name): string | null {
    const s = this.states[name];
    if (s?.status === 'downloading') return FILES_TEXT.downloading(label, s.done, s.total);
    if (s?.status === 'error') return FILES_TEXT.cantDownload(label, s.error ?? '');
    return null;
  }

  /** Fetch resource `name` (once: a second call while it runs waits for the same download); its path, or null when it
   *  failed (state `error`; `retry` tries again). */
  get(name: string): Promise<string | null> {
    const run = this.running.get(name);
    if (run) return run;
    const p = this.fetch(name).finally(() => this.running.delete(name));
    this.running.set(name, p);
    return p;
  }

  /** "Retry" after a failed download. */
  retry(name: string): Promise<string | null> {
    return this.get(name);
  }

  /** Choose resource `name` for a File param: fetched, then `set(path)` (the param's value). False when it failed. */
  async use(name: string, set: (path: string) => void): Promise<boolean> {
    const path = await this.get(name);
    if (path) set(path);
    return !!path;
  }

  private async fetch(name: string): Promise<string | null> {
    const b = runtime.backend;
    const was = this.states[name];
    this.states[name] = { ...IDLE, status: 'downloading', total: was?.total ?? null };
    try {
      const r = await b.call(
        'resources.get',
        { name },
        {
          onEvent: (e) => {
            if (e.type !== 'progress' || e.done === undefined || b !== runtime.backend) return;
            const s = this.states[name];
            if (s?.status === 'downloading') this.states[name] = { ...s, done: e.done, total: e.total ?? s.total };
          },
        },
      );
      if (b !== runtime.backend) return null;
      this.states[name] = { ...IDLE, status: 'cached', done: r.bytes, total: r.bytes, path: r.path };
      if (r.downloaded) log.event(`Downloaded ${name}`);
      return r.path;
    } catch (e) {
      if (b !== runtime.backend) return null;
      const info = toErrorInfo(e);
      this.states[name] = { ...IDLE, status: 'error', error: info.type === 'Cancelled' ? info.message : info.message.split('\n')[0] };
      log.error(`resources.get · ${name}`, info);
      return null;
    }
  }

  /** A new backend (its own cache): forget what this page fetched. */
  reset() {
    this.states = {};
    this.running.clear();
  }
}

export const resources = new Resources();
