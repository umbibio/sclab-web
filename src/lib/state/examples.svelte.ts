// Example datasets in the app (docs/contracts/examples-ui.md; the deploy's list: src/lib/examples.ts, demo/demo.json).
// The picker's "Example datasets" section opens one; so does `?demo=<id>` in the address (read once at startup, before
// the view-link fragment; the address bar cleaned). An example opens as a same-origin URL source through the usual
// open path (staged: downloaded by the browser, or by a Jupyter kernel, which then needs to reach this page's host; a
// failed download says why on the example's row with Retry), with no size check: its size is known and small. It adds
// a dataset (the open ones stay). Once open it is marked in its own data (rpc dataset.example, uns): the top bar's
// "Example" tag and its credit, the Citations tab's Data reference; the mark travels with the data (browser copies,
// restore points, a kernel's reattach, an export) and is put back whenever the example is read from its source again.
import type { DatasetSource, DatasetSummary, ExampleMark } from '../backend';
import { exampleUrl, loadExamples, type Example } from '../examples';
import { fmtInt, fmtSize } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { openPending } from './session';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { viewLinks } from './viewLinks.svelte';
import { viewerMode } from '../viewer/mode';

/** The words (designer's spec, docs/contracts/examples-ui.md). */
export const EX_TEXT = {
  section: 'Example datasets',
  open: 'Open',
  showAll: 'Show all',
  retry: 'Retry',
  tag: 'Example',
  openExample: 'Open example',
  /** line 1, muted: "2,700 × 32,738 · 5 MB" (the download size) */
  facts: (e: Pick<Example, 'cells' | 'genes' | 'bytes'>) => `${fmtInt(e.cells)} × ${fmtInt(e.genes)} · ${fmtSize(e.bytes)}`,
  /** line 2, muted: "10x Genomics · CC BY 4.0" */
  credit: (e: Pick<Example, 'source' | 'license'>) => `${e.source} · ${e.license}`,
  /** the tag's tooltip: the credit, the citation below */
  tip: (e: Pick<ExampleMark, 'source' | 'license' | 'citation'>) => `Source: ${e.source} · License: ${e.license}\n${e.citation}`,
  cantDownload: (name: string, detail: string) => `Can't download ${name} · ${detail}`,
  opened: (name: string) => `Opened example ${name}`,
  unknown: (id: string) => `No example named ${id}`,
};

/** Rows shown before "Show all". */
export const EX_SHOWN = 5;

const firstLine = (e: unknown) => {
  const info = toErrorInfo(e);
  return info.message.split('\n')[0] || info.type;
};

/** What dataset.example stores of an example. */
export const markOf = (e: Example): ExampleMark => ({
  id: e.id,
  name: e.name,
  source: e.source,
  source_url: e.source_url,
  license: e.license,
  license_url: e.license_url,
  citation: e.citation,
});

class Examples {
  /** the deploy's examples (demo/demo.json); [] without one: no section, `?demo` ignored */
  list = $state.raw<Example[]>([]);
  /** demo.json was read (or found missing) */
  loaded = $state(false);
  /** Show all was clicked */
  all = $state(false);
  /** the example being opened (its id) */
  opening = $state<string | null>(null);
  /** the last download that failed: its example and the row's line */
  error = $state<{ id: string; text: string } | null>(null);
  /** the picker scrolls to the section once (an unknown `?demo` id) */
  reveal = $state(false);
  private loading: Promise<Example[]> | null = null;
  private marking = false;
  private tried = new WeakSet<DatasetSummary>();

  /** the rows shown: all of them up to EX_SHOWN, else the first EX_SHOWN until Show all */
  get shown(): Example[] {
    return this.all || this.list.length <= EX_SHOWN ? this.list : this.list.slice(0, EX_SHOWN);
  }
  /** "Show all" is offered */
  get more(): boolean {
    return !this.all && this.list.length > EX_SHOWN;
  }
  /** an open is under way (this one, or any other: the picker opens one dataset at a time) */
  get busy(): boolean {
    // one load at a time: a dataset loading (a Stored row's Load, a switch) too
    return !!this.opening || !!dataset.opening || !!dataset.pending || !!datasets.loadingNow;
  }

  byId(id: string | null | undefined): Example | undefined {
    return id ? this.list.find((e) => e.id === id) : undefined;
  }
  /** the example a URL source is (its file under demo/ of this page) */
  byUrl(url: string): Example | undefined {
    return this.list.find((e) => {
      try {
        return exampleUrl(e) === url;
      } catch {
        return false;
      }
    });
  }

  /** Read demo/demo.json (once). */
  load(opts?: { base?: string; fetch?: typeof fetch }): Promise<Example[]> {
    this.loading ??= loadExamples(opts).then((list) => {
      this.list = list;
      this.loaded = true;
      return list;
    });
    return this.loading;
  }

  /** An example as a dataset source: its file, same origin, by URL. */
  sourceOf(e: Example): DatasetSource {
    return { kind: 'url', url: exampleUrl(e), name: e.file };
  }

  /**
   * Open an example: staged (the usual progress: Selected data, then the size check's reading phases, or the job card
   * in the workspace), no size check, then read as a new dataset; toast "Opened example <name>". A failed download:
   * "Can't download <name> · <detail>" on its row (Retry). A failed read shows in the size check, as for any file.
   * While it runs a waiting view link holds (it applies once the example is open). true: it opened.
   */
  async open(e: Example): Promise<boolean> {
    if (this.busy) return false;
    const src = this.sourceOf(e);
    this.error = null;
    this.opening = e.id;
    viewLinks.hold = true;
    try {
      // in the workspace the loader shows the progress (Open dataset…); the open datasets stay
      if (ui.screen === 'workspace' && !datasets.loader) datasets.add();
      try {
        await dataset.prepare(src);
      } catch (err) {
        dataset.error = null; // the row says it
        this.error = { id: e.id, text: EX_TEXT.cantDownload(e.name, firstLine(err)) };
        return false;
      }
      if (!dataset.pending) return false;
      const done = EX_TEXT.opened(e.name);
      if (ui.screen === 'workspace') await datasets.openFromLoader({ view: false, maxBarcodes: null, keepHvg: false, toast: done });
      else {
        Object.assign(dataset.pending, { phase: 'reading', startedAt: Date.now() }); // no size check: its reading phases
        await openPending(null);
        if (this.isOpen(src)) toasts.push('success', done);
      }
      if (!this.isOpen(src)) return false;
      await this.ensureMark();
      return true;
    } finally {
      this.opening = null;
      viewLinks.hold = false;
    }
  }

  /** The current dataset was read from `src` just now (nothing pending). */
  private isOpen(src: DatasetSource): boolean {
    const cur = dataset.source;
    return ui.screen === 'workspace' && !dataset.pending && !!dataset.summary && cur?.kind === 'url' && src.kind === 'url' && cur.url === src.url;
  }

  /**
   * The current dataset read from an example's file but not marked yet (just opened, or read from its source again: a
   * switch back, a restore by replay, a reopen after Stop): mark it (dataset.example), and its summary takes the mark.
   * Once per summary; nothing while a step or an open runs. The effect below calls this on every change of those.
   */
  async ensureMark(): Promise<void> {
    const s = dataset.summary;
    const src = dataset.source;
    const id = datasets.currentId;
    if (!s || s.example || !id || src?.kind !== 'url' || this.marking || this.tried.has(s)) return;
    if (dataset.pending || steps.busy) return;
    const e = this.byUrl(src.url);
    if (!e) return;
    this.marking = true;
    this.tried.add(s);
    try {
      const { example } = await runtime.backend.call('dataset.example', markOf(e));
      const now = dataset.summary;
      if (now && datasets.currentId === id && !now.example) dataset.summary = { ...now, example };
    } catch {
      // the tag and the reference wait for the next summary
    } finally {
      this.marking = false;
    }
  }

  // ---------------------------------------------------------------- ?demo=<id>

  /** `?demo=<id>` of the address: its id ('' when empty), the address bar cleaned of it (the fragment stays for the
   *  view-link reader); null when there is none. */
  read(loc: Pick<Location, 'pathname' | 'search' | 'hash'> | undefined = typeof location !== 'undefined' ? location : undefined): string | null {
    if (!loc) return null;
    const q = new URLSearchParams(loc.search);
    if (!q.has('demo')) return null;
    const id = (q.get('demo') ?? '').trim();
    q.delete('demo');
    const rest = q.toString();
    try {
      history.replaceState(history.state, '', `${loc.pathname}${rest ? `?${rest}` : ''}${loc.hash}`);
    } catch {
      // a sandboxed page: the argument stays, it was read
    }
    return id;
  }

  /**
   * Startup, before the view-link reader: `?demo` read once, the examples loaded. A known id opens straight away (a view
   * link in the same address waits for it, its banner's button "Open example"); an unknown one: the picker scrolled to
   * Example datasets, toast "No example named <id>"; no demo.json: nothing.
   */
  async start(loc?: Pick<Location, 'pathname' | 'search' | 'hash'>): Promise<void> {
    if (viewerMode.on) return; // no examples and no `?demo` in the viewer
    const id = this.read(loc);
    if (id === null) {
      await this.load();
      return;
    }
    viewLinks.hold = true; // a link in the same address waits for the example
    try {
      await this.load();
    } finally {
      viewLinks.hold = false;
    }
    await this.demo(id);
  }

  /** `?demo=<id>` once the list is known. */
  async demo(id: string): Promise<boolean> {
    if (!this.list.length || !id) return false;
    const e = this.byId(id);
    if (!e) {
      if (ui.screen === 'workspace' && !datasets.loader) datasets.add();
      this.reveal = true;
      toasts.push('warning', EX_TEXT.unknown(id));
      return false;
    }
    if (viewLinks.pending) viewLinks.demo = e.id;
    return this.open(e);
  }
}

export const examples = new Examples();

// an example read from its source again (or just opened) takes its mark back
$effect.root(() => {
  $effect(() => {
    void examples.ensureMark();
  });
});
