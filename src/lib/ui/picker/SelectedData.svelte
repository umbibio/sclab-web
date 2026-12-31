<!-- Selected data (Picker.dc.html aside): what Open opens. Open copies the file into Python and reads its
     headers (progress here), then the size check dialog opens (SizeCheck.dc.html). A .zarr (URL or folder) is the
     view-only path: read in place, it opens in view only (no size check; Load checks the size). A 10x mtx folder (S3
     listing, local folder or folder URL) shows its three roles: a select each (prefilled by detection, collapsed to
     "10x mtx · 3 files · Change" when all were found) or, for a folder URL, what probing found. The reason Open is
     off sits under it. -->
<script module lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { localFolders } from '../../state/localFolders.svelte';
  import { picker } from '../../state/picker.svelte';
  import { openView } from '../../state/session';

  /** The source into Python, then the size check (a Zarr skips it: it opens in view only). */
  function prepare(src: import('../../backend').DatasetSource): Promise<void> {
    return dataset
      .prepare(src)
      .then(() => {
        if (dataset.pending?.info.format === 'zarr') void openView();
      })
      .catch(() => {
        /* shown below */
      });
  }

  /** Open: the selected source into Python, then the size check. One load at a time: nothing while a dataset opens
   *  or loads (a Stored row's Load), false then. This computer: the file read again, a Zarr store read through its
   *  folder (state/localFolders.svelte.ts), then the same. */
  export function openSelected(): boolean {
    if (dataset.opening || dataset.pending || datasets.loadingNow || localFolders.opening) return false;
    if (picker.tab === 'folders') {
      if (!picker.source && picker.folderSel?.kind !== 'zarr') return false;
      void localFolders.openSelected(prepare);
      return true;
    }
    const src = picker.source;
    if (!src) return false;
    void prepare(src);
    return true;
  }
</script>

<script lang="ts">
  import { clock, fmtDuration, fmtInt, fmtSize } from '../../state/clock.svelte';
  import { FMT_LONG, fmtLong, formatOf } from '../../state/picker.svelte';
  import { FOLDERS_TEXT } from '../../state/localFolders.svelte';
  import { loadEstimate } from '../../storage/mtx';
  import { sizePair } from '../../nb';
  import { kernelOpenError } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { EARLY_WARNING_NOTE, earlyWarning, earlyWarningText } from '../../sizing';
  import Icon from '../Icon.svelte';
  import CompactStrip from '../boot/CompactStrip.svelte';
  import type { StripModel } from '../boot/bootModel';

  interface Sel {
    name: string;
    view: boolean;
    /** the mode badge's text when it isn't "Compute path" (a 10x mtx folder: "Loads into memory · about 0.9 GB") */
    mode?: string;
    rows: { label: string; value: string; mono: boolean }[];
    note: string;
    /** a remote .h5ad / 10x .h5 whose byte size says it likely won't fit: shown under the Size row */
    early?: string;
  }

  const VIEW_NOTE = 'Read in place · opens in view only · load to compute';
  const SERVER_NOTE = 'Read on the server · size check first, against kernel memory';
  /** an S3 object with a Jupyter kernel: the kernel downloads it (this browser signs the link) */
  const S3_KERNEL_NOTE = 'Downloaded by the kernel · size check first, against kernel memory';
  const kernel = $derived(runtime.backend.kind === 'kernel');
  /** a 10x mtx folder (S3 listing, local folder or folder URL): its roles, and why Open is off */
  const mtx = $derived(picker.mtxView);
  const mtxSel = $derived.by((): Sel | null => {
    const v = mtx;
    if (!v) return null;
    const m = v.model;
    const have = 3 - m.unset.length;
    const size = m.bytes > 0 ? fmtSize(m.bytes) : have ? 'Not reported' : 'Known after choosing files';
    const local = picker.tab === 'local';
    const folder = picker.tab === 'folders' ? (picker.folderMtx?.local?.where ?? '') : '';
    return {
      name: `${v.name}/`,
      view: false,
      mode: `Loads into memory${loadEstimate(m.matrixBytes) ? ` · ${loadEstimate(m.matrixBytes)}` : ''}`,
      rows: [
        { label: 'Source', value: folder || (local ? 'This computer' : v.where), mono: !local },
        { label: 'Size', value: m.unset.length ? `${size} · ${have} of 3 files` : size, mono: true },
        { label: 'Cells × genes', value: local || folder ? 'Known after reading' : headerShape(), mono: false },
      ],
      note: local || folder ? 'Copied into browser memory · then size check' : 'Size check from matrix header · then download',
    };
  });
  /** a remote mtx folder's shape: read from the matrix header when Open is pressed */
  function headerShape(): string {
    if (dataset.opening?.header) return 'Reading matrix header';
    const p = dataset.pending;
    if (p?.deferred) return `${fmtInt(p.info.n_obs ?? 0)} × ${fmtInt(p.info.n_vars ?? 0)} · from header`;
    return 'Known after reading';
  }
  /** why Open is off: a 10x mtx folder's roles, or a local file that is incomplete */
  const blocked = $derived(mtx?.model.blocked || (picker.tab === 'local' || picker.tab === 'folders' ? picker.fileProblem : ''));
  /** The early warning line for a remote file of `bytes` ('' when it fits or the size is unknown). */
  const earlyOf = (bytes: number | null | undefined) => {
    const w = earlyWarning(bytes);
    return w ? earlyWarningText(w) : '';
  };
  const sel = $derived.by((): Sel | null => {
    if (mtxSel) return mtxSel;
    if (picker.tab === 'folders') {
      // This computer: a file (uploaded on a kernel) or a Zarr store, Source "<folder>/<path>/"
      const p = picker.folderSel;
      if (!p) return null;
      if (p.kind === 'zarr')
        return {
          name: `${p.name}/`,
          view: true,
          rows: [
            { label: 'Source', value: p.where, mono: true },
            { label: 'Format', value: FMT_LONG.zarr, mono: false },
            { label: 'Size', value: 'Not reported · many files', mono: false },
            { label: 'Cells × genes', value: 'From Zarr metadata on open', mono: false },
          ],
          note: VIEW_NOTE,
        };
      return {
        name: p.name,
        view: false,
        rows: [
          { label: 'Source', value: p.where, mono: true },
          { label: 'Format', value: fmtLong(p.fmt, p.file.name), mono: false },
          { label: 'Size', value: fmtSize(p.file.size), mono: true },
          { label: 'Cells × genes', value: 'Known after reading', mono: false },
        ],
        note: kernel ? 'Uploaded to the kernel · then size check' : 'Copied into browser memory · then size check',
      };
    }
    const src = picker.source;
    const obj = picker.tab === 's3' ? picker.s3Object : null;
    if (obj) {
      const view = obj.fmt === 'zarr';
      return {
        name: obj.fmt === 'zarr' ? `${obj.name}/` : obj.name,
        view,
        rows: [
          { label: 'Source', value: obj.where, mono: true },
          { label: 'Format', value: fmtLong(obj.fmt, obj.name), mono: false },
          { label: 'Size', value: obj.size != null ? fmtSize(obj.size) : 'Not reported · many files', mono: obj.size != null },
          { label: 'Cells × genes', value: view ? 'From Zarr metadata on open' : 'Known after reading', mono: false },
        ],
        note: view ? VIEW_NOTE : kernel ? S3_KERNEL_NOTE : 'Downloaded into browser memory · then size check',
        ...(!view && earlyOf(obj.size) ? { early: earlyOf(obj.size) } : {}),
      };
    }
    if (!src) return null;
    if (src.kind === 'url') {
      const fmt = picker.parts.fmt || 'h5ad';
      const view = fmt === 'zarr';
      return {
        name: picker.parts.name,
        view,
        rows: [
          { label: 'Source', value: picker.parts.host, mono: true },
          { label: 'Format', value: fmtLong(fmt, picker.parts.path), mono: false },
          { label: 'Size', value: picker.urlSize, mono: !view },
          { label: 'Cells × genes', value: view ? 'From Zarr metadata on open' : 'Known after reading', mono: false },
        ],
        note: view ? VIEW_NOTE : 'Downloaded into browser memory · then size check',
        ...(!view && earlyOf(picker.urlBytes) ? { early: earlyOf(picker.urlBytes) } : {}),
      };
    }
    if (src.kind === 'dir') {
      return {
        name: src.name,
        view: true,
        rows: [
          { label: 'Source', value: 'This computer', mono: false },
          { label: 'Format', value: FMT_LONG.zarr, mono: false },
          { label: 'Size', value: fmtSize(picker.dir?.bytes ?? 0), mono: true },
          { label: 'Cells × genes', value: 'From Zarr metadata on open', mono: false },
        ],
        note: VIEW_NOTE,
      };
    }
    if (src.kind === 'mtx') return null; // shown by mtxSel
    if (src.kind === 'server') {
      // Server files (Jupyter kernel): read in place on the kernel machine
      const sf = formatOf(src.name) || 'h5ad';
      const view = sf === 'zarr';
      return {
        name: view ? `${src.name}/` : src.name,
        view,
        rows: [
          { label: 'Source', value: src.where, mono: true },
          { label: 'Format', value: fmtLong(sf, src.name), mono: false },
          { label: 'Size', value: src.bytes != null ? fmtSize(src.bytes) : 'Not reported · many files', mono: src.bytes != null },
          { label: 'Cells × genes', value: view ? 'From Zarr metadata on open' : 'Known after reading', mono: false },
        ],
        note: view ? VIEW_NOTE : SERVER_NOTE,
      };
    }
    const fmt = formatOf(src.file.name) || 'h5ad';
    return {
      name: src.file.name,
      view: false,
      rows: [
        { label: 'Source', value: 'This computer', mono: false },
        { label: 'Format', value: fmtLong(fmt, src.file.name), mono: false },
        { label: 'Size', value: fmtSize(src.file.size), mono: true },
        { label: 'Cells × genes', value: 'Known after reading', mono: false },
      ],
      note: kernel ? 'Uploaded to the kernel · then size check' : 'Copied into browser memory · then size check',
    };
  });

  /** Empty state: '' while a URL check runs (a spinner shows instead). */
  const noSelText = $derived.by(() => {
    if (picker.tab === 'local') return 'No file chosen';
    if (picker.tab === 's3' || picker.tab === 'server' || picker.tab === 'folders') return 'No dataset selected';
    if (!picker.urlText.trim()) return 'No dataset selected';
    if (picker.busy) return '';
    if (picker.unchecked) return 'URL not checked';
    return 'URL not usable · see failed checks';
  });

  const continueNote = $derived(
    !sel ? '' : blocked ? blocked : runtime.status === 'failed' ? 'Retry under Browser runtime · then continue' : runtime.status === 'booting' ? 'Opens when Python is ready' : '',
  );

  const strip = $derived.by((): StripModel | null => {
    // a Zarr store of this computer, listed before it opens (over 1 s)
    if (localFolders.reading != null) return { tone: 'run', shape: 'running', title: FOLDERS_TEXT.readingFolder(localFolders.reading), detail: picker.folderSel?.name ?? '', bar: 'ind' };
    const o = dataset.opening;
    if (!o) return null;
    if (o.waiting) return { tone: 'run', shape: 'running', title: 'Waiting for Python', detail: o.name, bar: 'ind' };
    const pct = o.total ? Math.round(((o.done ?? 0) / o.total) * 100) : undefined;
    // a Jupyter kernel downloads it ("Downloading to the kernel", "1.2 of 3.4 GB"), or a file from here goes up to it
    const toKernel = kernel && (o.label === 'Downloading' || o.label === 'Uploading');
    return {
      tone: 'run',
      shape: 'running',
      title: toKernel ? `${o.label} to the kernel` : o.label || (o.header ? 'Reading matrix header' : 'Copying file'),
      measure: pct !== undefined ? `${pct}%` : fmtDuration(clock.since(o.startedAt)),
      detail: o.lastLine || (o.total ? (toKernel ? sizePair(o.done ?? 0, o.total) : `${fmtSize(o.done ?? 0)} of ${fmtSize(o.total)}`) : o.name),
      bar: pct !== undefined ? 'det' : 'ind',
      pct,
    };
  });

  const err = $derived(dataset.error);
  const kerr = $derived(kernelOpenError(err));

  const go = openSelected;
</script>

<aside class="sel" aria-label="Selected data">
  <h2 class="panel-title">Selected data</h2>
  {#if !sel && picker.tab === 'url' && picker.busy}
    <p class="muted checking"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />Checking URL</p>
  {:else if !sel}
    <p class="muted">{noSelText}</p>
  {:else}
    <strong class="name mono">{sel.name}</strong>
    {#if sel.view}
      <span class="mode view"><Icon name="eye" size={14} />View-only path</span>
    {:else}
      <span class="mode">{sel.mode || 'Compute path'}</span>
    {/if}
    {#if mtx}
      {#if mtx.short}
        <div class="short">
          <Icon name="check" size={16} style="color:var(--sc-ok)" />
          <span>10x mtx · 3 files</span>
          <span class="dot" aria-hidden="true">·</span>
          <button type="button" class="linkbtn" aria-label="Change the 10x mtx files" onclick={() => picker.expandMtx()}>Change</button>
        </div>
      {:else if mtx.mode === 'select'}
        <div role="group" aria-label="10x mtx files" class="roles">
          <span class="head">{FMT_LONG.mtx}</span>
          {#each mtx.model.roles as m (m.role)}
            <label class="role">
              {m.label}
              <select name="picker-role-{m.role}" class="field mono" data-sc="field" class:empty={!m.value} onchange={(e) => picker.setRole(m.role, e.currentTarget.value)}>
                <option value="" selected={!m.value}>Choose a file</option>
                {#each mtx.options as o (o)}<option value={o} selected={o === m.value}>{o}</option>{/each}
              </select>
              <span class="rsize sc-num">{m.size ? fmtSize(m.size) : ''}</span>
            </label>
          {/each}
        </div>
      {:else}
        <div class="roles">
          <span class="head">{FMT_LONG.mtx}</span>
          <ul aria-label="10x mtx files">
            {#each mtx.model.roles as m (m.role)}
              <li class="prole">
                <span class="rl">{m.label}</span>
                <span class="found">
                  <Icon name={m.value ? 'check' : 'x'} size={16} style="color:{m.value ? 'var(--sc-ok)' : 'var(--sc-danger)'};flex:0 0 auto;margin-top:2px" />
                  {#if m.value}
                    <span class="mono fname">{m.value}</span>
                  {:else}
                    <span class="miss">Missing {mtx.tried[m.role]}</span>
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    {/if}
    <dl>
      {#each sel.rows as r (r.label)}
        <div>
          <dt>{r.label}</dt>
          <dd class:mono={r.mono}>{r.value}</dd>
        </div>
        {#if r.label === 'Size' && sel.early}
          <div class="early" role="note">
            <Icon name="triangle-alert" size={16} style="color:var(--sc-warn);flex:0 0 auto;margin-top:2px" />
            <span class="early-text">
              <strong>{sel.early}</strong>
              <span class="early-note">{EARLY_WARNING_NOTE}</span>
            </span>
          </div>
        {/if}
      {/each}
    </dl>
    <p class="note">{sel.note}</p>
  {/if}

  {#if strip}
    <CompactStrip m={strip} />
  {/if}
  {#if picker.tab === 'folders' && localFolders.openError}
    <div class="notice danger" role="alert">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span>{localFolders.openError}</span>
    </div>
  {/if}
  {#if err && kerr}
    <!-- the kernel's download: what happened · what to do, and its buttons -->
    <div class="notice danger" role="alert">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span class="kerr">
        <span><strong>{kerr.what}</strong> · {kerr.todo}</span>
        <span class="kerr-act">
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={go}>Retry</button>
          {#if kerr.cancel}<button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => (dataset.error = null)}>Cancel</button>{/if}
        </span>
      </span>
    </div>
  {:else if err}
    <div class="notice danger" role="alert">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <!-- FileIncomplete's message is the whole sentence (hdf5Header.ts); LinkUnreachable's is the link check's words
           ("Can't reach <host> · …", worker.ts download), a kernel's refused download its own ("Can't download <name> ·
           …", kernel.py) -->
      {#if err.type === 'LinkUnreachable' || (err.type === 'HTTPError' && err.message.startsWith("Can't download "))}
        <span>{err.message}</span>
      {:else}
        <span><strong>Can't open</strong> · {err.type === 'FileIncomplete' ? '' : `${err.type}: `}{err.message}</span>
      {/if}
    </div>
  {/if}

  <div class="go">
    <button
      type="button"
      class="btn"
      data-sc="btn-primary"
      disabled={!sel || !!blocked || !!dataset.opening || !!dataset.pending || !!datasets.loadingNow || localFolders.opening}
      title={!sel ? 'No dataset selected' : datasets.loadingNow || undefined}
      aria-describedby={continueNote ? 'continue-note' : undefined}
      onclick={go}
    >
      Open
    </button>
    {#if continueNote}<span id="continue-note" class="cap" class:why={!!blocked}>{continueNote}</span>{/if}
  </div>
</aside>

<style>
  .sel {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .muted {
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .checking {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .name {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .short {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .dot {
    color: var(--sc-faint);
  }
  .linkbtn {
    padding: 0 2px;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .roles {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .head {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .role {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr) auto;
    gap: var(--sc-s-2);
    align-items: center;
    color: var(--sc-muted);
  }
  .role select {
    font-size: var(--sc-fs-sm);
  }
  .role select.empty {
    font-family: inherit;
    color: var(--sc-muted);
  }
  .rsize {
    min-width: 44px;
    text-align: right;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .roles ul {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .prole {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    gap: var(--sc-s-2);
  }
  .rl {
    color: var(--sc-muted);
  }
  .found {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .fname {
    font-size: var(--sc-fs-sm);
    padding-top: 1px;
    overflow-wrap: anywhere;
  }
  .miss {
    color: var(--sc-danger-ink);
    font-weight: var(--sc-fw-medium);
    overflow-wrap: anywhere;
  }
  .why {
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
  }
  .mode {
    align-self: flex-start;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    padding: 1px 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    border: 1px solid var(--sc-line);
  }
  .mode.view {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding-left: 4px;
    background: var(--sc-view-soft);
    color: var(--sc-view-ink);
    border-color: var(--sc-view-line);
  }
  .mode.view :global(svg) {
    color: var(--sc-view);
  }
  dl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  dl div {
    display: grid;
    grid-template-columns: 104px minmax(0, 1fr);
    gap: var(--sc-s-2);
  }
  dl div.early {
    display: flex;
    gap: var(--sc-s-2);
    align-items: flex-start;
  }
  .early-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .early-text strong {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-warn-ink);
    overflow-wrap: anywhere;
  }
  .early-note {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  dt {
    color: var(--sc-muted);
  }
  dd {
    overflow-wrap: anywhere;
  }
  .note {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink-2);
  }
  .go {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .notice span {
    line-height: var(--sc-lh-body);
    overflow-wrap: anywhere;
  }
  .kerr {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .kerr-act {
    display: flex;
    gap: var(--sc-s-2);
  }
</style>
