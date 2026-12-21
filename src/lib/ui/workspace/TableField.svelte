<!-- Attach Metadata's Table (StepPanel.dc.html, File; Files spec 2026-12-15): the file field's picker (FilePicker: the
     library's cell tables, Upload… through the Add file dialog with its kind locked, "Server file…" with a kernel or "S3
     or URL…" in the browser (TableDialog: a table file of the Jupyter server's files, of a bucket, or a pasted URL),
     Manage files; "missing" and "changed" states for a path History recorded). Every table is a library file (Files,
     src/lib/files.ts): the step's `path` is its library path, and an S3 file or a URL is downloaded into the library (the
     field showing its name and the source line "s3 · bucket/dir/" meanwhile; a server file is copied in, "server ·
     host/dir/"). The table's barcode-like column becomes the Key column. Below: the table's size ("1,700,000 rows ·
     15 columns") and the match line ("11,790 of 11,834 cells matched · 44 not in table"), recomputed when the key
     column, dataset key or target changes (table.preview); or "Can't read annotations.csv · <reason>". No rows preview
     (the user's decision). A big table takes seconds per phase: a status line "Downloading table · 12 of 34 MB", then
     "Reading table · …" (the preview, then the panel's own read until its Columns list arrives), with Cancel while
     downloading or previewing: in the step header's strip (docs/contracts/progress-strip.md), with its bar. A built-in resource (sclab dev76 `resources`, the picker's "Built-in" section) is
     fetched into the backend's cache, then taken as a library file is (its cached file previewed, then set). -->
<script lang="ts">
  import { fmtCount, MB } from '../../nb';
  import { onDestroy, untrack } from 'svelte';
  import { progress as jobs } from '../../state/progress.svelte';
  import type { BackendEvent, LibraryFile, ResourceChoice, TablePreview } from '../../backend';
  import { fmtInt, fmtMB } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import type { TableChoice } from '../../state/tablebrowser.svelte';
  import { files, FileFieldState } from '../../state/files.svelte';
  import Icon from '../Icon.svelte';
  import FilePicker from '../files/FilePicker.svelte';
  import GeneOverlapLine from '../files/GeneOverlapLine.svelte';
  import TableDialog from './TableDialog.svelte';

  let {
    step,
    label,
    values,
    locked,
    set,
    accept = '.csv,.tsv,.txt,.gz,.xlsx',
    takes = undefined,
    resources = [],
  }: {
    step: string;
    label: string;
    values: Record<string, unknown>;
    locked: boolean;
    set: (param: string, v: unknown) => void;
    /** the File param's suffixes (fileParamField): the upload's accept attribute, the files the picker and dialog take */
    accept?: string;
    takes?: (name: string) => boolean;
    /** the param's built-in resources (sclab dev76) */
    resources?: ResourceChoice[];
  } = $props();

  const uid = $derived(`p-${step}-path`.replace(/\s+/g, '_'));
  const path = $derived(typeof values.path === 'string' ? values.path : '');
  /** the picker: the library's cell tables; a file chosen there is previewed, then set */
  // svelte-ignore state_referenced_locally
  const field = new FileFieldState('table', (f) => void take(f), takes);
  field.onResource = (p, name) => void take({ path: p, name } as LibraryFile);
  $effect(() => {
    void files.list;
    void field.resolve(path);
  });

  let preview = $state.raw<TablePreview | null>(null);
  /** the table can't be read (or uploaded): the reason, shown as "Can't read <name> · <reason>" */
  let error = $state('');
  let errName = $state('');
  let busy = $state(false);
  /** the table in use was taken from this pasted URL (the dialog opens on it): the path it was saved under */
  let fromUrl = $state<{ path: string; url: string } | null>(null);
  const tableUrl = $derived(fromUrl && fromUrl.path === path ? fromUrl.url : null);
  /** the Choose a table dialog is open */
  let browsing = $state(false);
  /** a table taken from S3 and still downloading: its name and source line */
  let fetching = $state<{ name: string; where: string } | null>(null);
  /** where the table in use came from (S3, the server's files, or the copy a kernel kept), for the path it was saved under */
  let from = $state<{ path: string; where: string } | null>(null);
  const whereLine = $derived(fetching ? fetching.where : from && from.path === path ? from.where : '');
  /** a kernel reads the table itself: its phase is worded "Reading on the kernel" */
  const kernel = $derived(runtime.isKernel);
  const reading = $derived(kernel ? 'Reading on the kernel' : 'Reading table');
  let seq = 0;
  /** a failed upload (Replace file with an unreadable one) keeps its error over the previous table until the request
   *  changes: busy going false would otherwise reload the previous table and clear it */
  let failedAsk = '';
  /** the request the preview shown answers: the upload's preview answers the key column it sets, not asked again */
  let answered = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** a long phase under way: its label and progress (bytes); `cancel`: Cancel shows (the upload's phases) */
  let phase = $state<{ label: string; done?: number; total?: number; cancel: boolean } | null>(null);
  /** the panel's own read of a new table: its Columns list comes with the panel state for this path */
  const panel = $derived(steps.panels[step]);
  const parsing = $derived(!!path && !!preview && !!panel && !panel.error && panel.params.path?.value !== path);
  const status = $derived.by(() => {
    if (phase) {
      const { label, done, total } = phase;
      return total && total >= MB && done != null ? `${label} · ${fmtMB(done)} of ${fmtMB(total)} MB` : label;
    }
    return parsing ? reading : '';
  });
  const canCancel = $derived(!!phase?.cancel && (phase.label === 'Downloading table' || runtime.backend.canInterrupt));
  /** progress events of the call `k` (a newer one owns the line) */
  const progress = (k: number) => (e: BackendEvent) => {
    if (e.type === 'progress' && k === seq && phase) phase = { ...phase, done: e.done, total: e.total };
  };
  // the Run area's blocked line ("Choose a table file") waits while a table comes in
  $effect(() => {
    ui.tableFetching = busy || parsing;
  });

  const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
  const req = (on: unknown) => ({
    path,
    on: typeof on === 'string' ? on : null,
    key: typeof values.key === 'string' ? values.key : null,
    target: values.target === 'var' ? 'var' : 'obs',
  });

  // the preview follows the table, key column, dataset key and target
  const ask = $derived(path ? JSON.stringify(req(values.on)) : '');
  $effect(() => {
    const a = ask;
    clearTimeout(timer);
    if (!a) {
      // an upload under way has no path yet: setting `busy` re-runs this, and it must not drop the upload's answer
      if (busy) return;
      seq++;
      preview = null;
      error = '';
      answered = '';
      fromUrl = null;
      from = null;
      if (!busy) phase = null;
      return;
    }
    if (busy) return; // an upload sets the values, then asks itself
    if (a === failedAsk || a === answered) return;
    failedAsk = '';
    timer = setTimeout(() => void load(JSON.parse(a)), 120);
  });

  async function load(r: ReturnType<typeof req>) {
    const k = ++seq;
    phase = { label: reading, cancel: false };
    try {
      const pv = await runtime.backend.call('table.preview', r, { onEvent: progress(k) });
      if (k !== seq) return;
      preview = pv;
      error = '';
      answered = JSON.stringify(r);
    } catch (e) {
      if (k !== seq || toErrorInfo(e).type === 'Stopped') return;
      preview = null;
      errName = r.path.split('/').pop() ?? r.path;
      error = firstLine(e);
    } finally {
      if (k === seq) phase = null;
    }
  }

  /** Cancel: the download (aborted) or the preview's read (interrupted); the table in use stays */
  function cancel() {
    runtime.backend.cancel();
  }

  /** A table from the dialog: a URL (an S3 file by its https URL) downloaded into Files, or a server file copied in;
   *  then taken as any library file. */
  async function fromSource(src: { url: string; name?: string; where?: string } | { server: string; name: string; where: string }) {
    if (locked || busy) return;
    busy = true;
    const k = ++seq;
    const shownName = 'server' in src ? src.name : (src.name || src.url.split('?')[0].split('/').pop() || src.url);
    const where = src.where ?? '';
    if (where) fetching = { name: shownName, where };
    // a kernel fetches a URL itself: it reads on the kernel; the browser downloads it first
    phase = { label: 'server' in src || kernel ? reading : 'Downloading table', cancel: !('server' in src) };
    let file: LibraryFile;
    try {
      const r = await runtime.backend.call(
        'files.add',
        'server' in src ? { server: src.server, name: src.name, kind: 'table' } : { url: src.url, ...(src.name ? { name: src.name } : {}), kind: 'table' },
        { onEvent: progress(k) },
      );
      file = r.file;
      void files.load();
    } catch (e) {
      busy = false;
      fetching = null;
      phase = null;
      if (k !== seq || ['Stopped', 'Cancelled'].includes(toErrorInfo(e).type)) return;
      if (!path) preview = null;
      errName = shownName;
      error = firstLine(e);
      failedAsk = ask;
      return;
    }
    busy = false;
    await take(file, 'url' in src && !where ? src.url : null, where);
  }

  /** Take library file `f`: preview it with its barcode-like column as the key column, then set it. */
  async function take(f: LibraryFile, url: string | null = null, where = '') {
    if (locked || busy) return;
    busy = true;
    const k = ++seq;
    if (where) fetching = { name: f.name, where };
    phase = { label: reading, cancel: true };
    try {
      const pv = await runtime.backend.call('table.preview', { ...req(null), path: f.path }, { onEvent: progress(k) });
      if (k !== seq) return;
      preview = pv;
      error = '';
      fromUrl = url ? { path: f.path, url } : null;
      // the line under the name: where an S3 or server table came from
      from = where ? { path: f.path, where } : null;
      // the request the values below make (req's keys in order): answered by this preview
      answered = JSON.stringify({ ...req(pv.on), path: f.path });
      set('path', f.path);
      set('on', pv.on);
    } catch (e) {
      // Cancel: the table in use (if any) stays, without an error
      if (k !== seq || ['Stopped', 'Cancelled'].includes(toErrorInfo(e).type)) return;
      // a table already in use stays (its preview too): the error says so
      if (!path) preview = null;
      errName = f.name;
      error = firstLine(e);
      failedAsk = ask;
    } finally {
      busy = false;
      fetching = null;
      phase = null;
    }
  }

  /** Use table in the dialog: close it, then download an S3 table by its https URL or copy a server file in. */
  function useTable(c: TableChoice) {
    browsing = false;
    void fromSource(c.kind === 'server' ? { server: c.path, name: c.name, where: c.where } : { url: c.url, ...(c.name ? { name: c.name } : {}), ...(c.where ? { where: c.where } : {}) });
  }

  const match = $derived.by(() => {
    const p = preview;
    if (!p || p.matched === null) return '';
    const miss = p.total - p.matched;
    return `${fmtInt(p.matched)} of ${fmtInt(p.total)}\u00a0${p.noun} matched${miss ? ` · ${fmtInt(miss)} not in table` : ''}`;
  });

  // the status line and its Cancel show in the step's strip (StepStrip)
  $effect(() => {
    const key = step;
    const f = status
      ? { text: status, progress: phase?.total && phase.done != null ? phase.done / phase.total : null, cancel: canCancel, onCancel: cancel }
      : null;
    untrack(() => jobs.setFile(key, f));
    return () => untrack(() => jobs.setFile(key, null));
  });
  onDestroy(() => {
    clearTimeout(timer);
    ui.tableFetching = false;
  });
</script>

<div class="param">
  <label for={uid} class="lbl">{label}</label>
  <FilePicker st={field} id={uid} {locked} {busy} {accept} {resources} onserver={() => (browsing = true)} onother={() => (browsing = true)} />
  <!-- a table attached to genes: the gene-overlap line (cell tables: none) -->
  {#if field.status === 'ok' && preview?.noun === 'genes'}<GeneOverlapLine file={field.file} />{/if}
  {#if fetching}
    <span class="picked"><Icon name="file-text" size={16} /><span class="mono">{fetching.name}</span></span>
  {/if}
  {#if whereLine}<span class="where mono">{whereLine}</span>{/if}
  {#if field.status === 'missing' || field.status === 'changed'}
    <!-- the picker says it: missing, or changed with Use current -->
  {:else if error}
    <span class="err" role="alert">Can't read {errName} · {error}{#if preview && path}&nbsp;· still using {preview.name}{/if}</span>
  {:else if preview}
    <div class="pv">
      <span class="cap">{fmtCount(preview.n_rows, 'row')} · {fmtCount(preview.columns.length, 'column')}</span>
      {#if preview.problem}
        <span class="err">{preview.problem}</span>
      {:else}
        <span class="match" class:updating={steps.refreshing[step]} aria-busy={steps.refreshing[step] || undefined}
          >{#if steps.refreshing[step]}<Icon name="loader-circle" size={12} spin />{/if}{match}</span
        >
      {/if}
    </div>
  {/if}
</div>
{#if browsing}<TableDialog origin={dataset.s3Dir} serverDir={dataset.serverDir} {tableUrl} accept={takes} onuse={useTable} onclose={() => (browsing = false)} />{/if}

<style>
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .picked {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .picked :global(svg) {
    flex: 0 0 auto;
    color: var(--sc-muted);
  }
  .where {
    margin-top: calc(-1 * var(--sc-s-1));
    padding-left: 20px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .pv {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .match {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  /* a checkbox or key change is being re-matched (panel refresh): dim until it answers */
  .match.updating {
    opacity: 0.55;
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
    overflow-wrap: anywhere;
  }
</style>
