<!-- Attach Metadata's Table (StepPanel.dc.html, File): drop a table, Choose file (Replace file once one is picked) or
     paste an https:// URL, or Browse S3 (TableDialog: a table file of a bucket, downloaded by its https URL; the field
     shows its name and the source line "s3 · bucket/dir/" meanwhile). The file goes to uploads/ in Python's working directory (table.upload); its relative path is
     the step's `path`, and its barcode-like column becomes the Key column. Below: the table's size ("1,700,000 rows ·
     15 columns") and the match line ("11,790 of 11,834 cells matched · 44 not in table"), recomputed when the key
     column, dataset key or target changes (table.preview); or "Can't read annotations.csv · <reason>". A big table
     takes seconds per phase: a status line "Downloading table · 12 of 34 MB", then "Reading table · …" (the preview,
     then the panel's own read until its Columns list arrives), with Cancel while downloading or previewing. -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { onDestroy } from 'svelte';
  import type { BackendEvent, TablePreview } from '../../backend';
  import { fmtInt, fmtMB } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import type { TableChoice } from '../../state/tablebrowser.svelte';
  import Icon from '../Icon.svelte';
  import TableDialog from './TableDialog.svelte';

  let {
    step,
    label,
    values,
    locked,
    set,
  }: { step: string; label: string; values: Record<string, unknown>; locked: boolean; set: (param: string, v: unknown) => void } = $props();

  const ACCEPT = '.csv,.tsv,.txt,.gz,.xlsx';
  const uid = $derived(`p-${step}-path`.replace(/\s+/g, '_'));
  const path = $derived(typeof values.path === 'string' ? values.path : '');
  const name = $derived(path.split('/').pop() ?? '');

  let preview = $state.raw<TablePreview | null>(null);
  /** the table can't be read (or uploaded): the reason, shown as "Can't read <name> · <reason>" */
  let error = $state('');
  let errName = $state('');
  let busy = $state(false);
  let over = $state(false);
  let url = $state('');
  /** the Choose a table dialog is open */
  let browsing = $state(false);
  /** a table taken from S3 and still downloading: its name and source line */
  let fetching = $state<{ name: string; where: string } | null>(null);
  /** where the table in use came from (S3 only), for the path it was saved under */
  let from = $state<{ path: string; where: string } | null>(null);
  const whereLine = $derived(fetching ? fetching.where : from && from.path === path ? from.where : '');
  let input = $state<HTMLInputElement>();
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
      return total && total >= 2 ** 20 && done != null ? `${label} · ${fmtMB(done)} of ${fmtMB(total)} MB` : label;
    }
    return parsing ? 'Reading table' : '';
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
      seq++;
      preview = null;
      error = '';
      answered = '';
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
    phase = { label: 'Reading table', cancel: false };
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

  /** Upload a table, then preview it with its barcode-like column as the key column. */
  async function upload(src: { file: File } | { url: string; name?: string; where?: string }) {
    if (locked || busy) return;
    busy = true;
    const k = ++seq;
    const shownName = 'file' in src ? src.file.name : (src.name ?? src.url.split('?')[0].split('/').pop() ?? src.url);
    if ('url' in src && src.where) fetching = { name: shownName, where: src.where };
    phase = { label: 'url' in src ? 'Downloading table' : 'Reading table', cancel: true };
    try {
      const up = await runtime.backend.call(
        'table.upload',
        'file' in src ? { file: src.file, name: src.file.name } : { url: src.url, ...(src.name ? { name: src.name } : {}) },
        { onEvent: progress(k) },
      );
      if (k === seq) phase = { label: 'Reading table', cancel: true };
      const pv = await runtime.backend.call('table.preview', { ...req(null), path: up.path }, { onEvent: progress(k) });
      if (k !== seq) return;
      preview = pv;
      error = '';
      url = '';
      from = 'url' in src && src.where ? { path: up.path, where: src.where } : null;
      // the request the values below make (req's keys in order): answered by this preview
      answered = JSON.stringify({ ...req(pv.on), path: up.path });
      set('path', up.path);
      set('on', pv.on);
    } catch (e) {
      // Cancel: the table in use (if any) stays, without an error
      if (k !== seq || ['Stopped', 'Cancelled'].includes(toErrorInfo(e).type)) return;
      // a table already in use stays (its preview too): the error says so
      if (!path) preview = null;
      errName = shownName;
      error = firstLine(e);
      failedAsk = ask;
    } finally {
      busy = false;
      fetching = null;
      phase = null;
    }
  }

  /** Use table in the dialog: close it and download the table by its https URL. */
  function useS3(c: TableChoice) {
    browsing = false;
    void upload({ url: c.url, name: c.name, where: c.where });
  }

  function picked(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) void upload({ file: f });
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    over = false;
    const f = e.dataTransfer?.files?.[0];
    if (f) void upload({ file: f });
  }

  function urlKey(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const u = url.trim();
    if (/^https?:\/\//i.test(u)) void upload({ url: u });
  }

  const match = $derived.by(() => {
    const p = preview;
    if (!p || p.matched === null) return '';
    const miss = p.total - p.matched;
    return `${fmtInt(p.matched)} of ${fmtInt(p.total)}\u00a0${p.noun} matched${miss ? ` · ${fmtInt(miss)} not in table` : ''}`;
  });

  onDestroy(() => {
    clearTimeout(timer);
    ui.tableFetching = false;
  });
</script>

<div class="param">
  <label for={uid} class="lbl">{label}</label>
  <div
    class="drop"
    class:over
    role="group"
    aria-label="{label} file"
    ondragover={(e) => {
      e.preventDefault();
      if (!locked) over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={drop}
  >
    {#if fetching || path}
      <span class="picked"><Icon name="file-text" size={16} /><span class="mono">{fetching ? fetching.name : name}</span></span>
      {#if whereLine}<span class="where mono">{whereLine}</span>{/if}
    {:else}
      <span class="hint">Drop .csv, .tsv, .txt, .gz or .xlsx</span>
    {/if}
    {#if status}
      <div class="dling">
        <span class="st" role="status"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />{status}</span>
        {#if canCancel}<button type="button" class="btn" data-sc="btn-secondary" onclick={cancel}>Cancel</button>{/if}
      </div>
    {/if}
    <div class="row">
      <button id={uid} type="button" class="btn" data-sc="btn-secondary" disabled={locked || busy} onclick={() => input?.click()}>
        {#if busy}<Icon name="loader-circle" size={16} spin />{:else if locked}<Icon name="lock" size={16} />{/if}
        {path || fetching ? 'Replace file' : 'Choose file'}
      </button>
      <button type="button" class="btn" data-sc="btn-secondary" disabled={locked || busy} onclick={() => (browsing = true)}>Browse S3</button>
      <input
        type="url"
        name="{uid}-url"
        class="field url"
        data-sc="field"
        aria-label="Table URL"
        placeholder="or paste an https:// URL"
        disabled={locked || busy}
        bind:value={url}
        onkeydown={urlKey}
      />
      <input bind:this={input} type="file" name="{uid}-file" accept={ACCEPT} hidden onchange={picked} />
    </div>
  </div>
  {#if error}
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
{#if browsing}<TableDialog origin={dataset.s3Dir} onuse={useS3} onclose={() => (browsing = false)} />{/if}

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
  .drop {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    border: 1px dashed var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .drop.over {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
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
  .dling {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-run-ink);
  }
  .dling .st {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .row {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .row .btn {
    gap: var(--sc-s-1);
  }
  .url {
    flex: 1 1 160px;
    width: auto;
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
