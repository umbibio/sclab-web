<!-- Selected data (Picker.dc.html aside): what Continue opens. Continue copies the file into Python and reads its
     headers (progress here), then the size check dialog opens (SizeCheck.dc.html). A .zarr (URL or folder) is the
     view-only path: read in place, it opens in view only (no size check; Load checks the size). -->
<script lang="ts">
  import { clock, fmtDuration, fmtSize } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { FMT_LONG, formatOf, picker } from '../../state/picker.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { openView } from '../../state/session';
  import Icon from '../Icon.svelte';
  import CompactStrip from '../boot/CompactStrip.svelte';
  import type { StripModel } from '../boot/bootModel';

  const VIEW_NOTE = 'Read in place · opens in view only · load to compute';
  const sel = $derived.by(() => {
    const src = picker.source;
    if (!src) return null;
    if (src.kind === 'url') {
      const fmt = picker.parts.fmt || 'h5ad';
      const view = fmt === 'zarr';
      return {
        name: picker.parts.name,
        view,
        rows: [
          { label: 'Source', value: picker.parts.host, mono: true },
          { label: 'Format', value: FMT_LONG[fmt], mono: false },
          { label: 'Size', value: picker.urlSize, mono: !view },
          { label: 'Cells × genes', value: view ? 'From Zarr metadata on open' : 'Known after reading', mono: false },
        ],
        note: view ? VIEW_NOTE : 'Downloaded into browser memory · then size check',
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
    const fmt = formatOf(src.file.name) || 'h5ad';
    return {
      name: src.file.name,
      view: false,
      rows: [
        { label: 'Source', value: 'This computer', mono: false },
        { label: 'Format', value: FMT_LONG[fmt], mono: false },
        { label: 'Size', value: fmtSize(src.file.size), mono: true },
        { label: 'Cells × genes', value: 'Known after reading', mono: false },
      ],
      note: 'Copied into browser memory · then size check',
    };
  });

  /** Empty state: '' while a URL check runs (a spinner shows instead). */
  const noSelText = $derived.by(() => {
    if (picker.tab === 'local') return 'No file chosen';
    if (!picker.urlText.trim()) return 'No dataset selected';
    if (picker.busy) return '';
    if (picker.unchecked) return 'URL not checked';
    return 'URL not usable · see failed checks';
  });

  const continueNote = $derived(
    !sel ? '' : runtime.status === 'failed' ? 'Retry under Browser runtime, then continue' : runtime.status === 'booting' ? 'Opens when Python is ready' : '',
  );

  const strip = $derived.by((): StripModel | null => {
    const o = dataset.opening;
    if (!o) return null;
    if (o.waiting) return { tone: 'run', shape: 'running', title: 'Waiting for Python', detail: o.name, bar: 'ind' };
    const pct = o.total ? Math.round(((o.done ?? 0) / o.total) * 100) : undefined;
    return {
      tone: 'run',
      shape: 'running',
      title: o.label || 'Copying file',
      measure: pct !== undefined ? `${pct}%` : fmtDuration(clock.since(o.startedAt)),
      detail: o.lastLine || (o.total ? `${fmtSize(o.done ?? 0)} of ${fmtSize(o.total)}` : o.name),
      bar: pct !== undefined ? 'det' : 'ind',
      pct,
    };
  });

  const err = $derived(dataset.error);

  function go() {
    const src = picker.source;
    if (!src || dataset.opening || dataset.pending) return;
    dataset
      .prepare(src)
      .then(() => {
        // a Zarr skips the size check: it opens in view only
        if (dataset.pending?.info.format === 'zarr') void openView();
      })
      .catch(() => {
        /* shown below */
      });
  }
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
      <span class="mode">Compute path</span>
    {/if}
    <dl>
      {#each sel.rows as r (r.label)}
        <div>
          <dt>{r.label}</dt>
          <dd class:mono={r.mono}>{r.value}</dd>
        </div>
      {/each}
    </dl>
    <p class="note">{sel.note}</p>
  {/if}

  {#if strip}
    <CompactStrip m={strip} />
  {/if}
  {#if err}
    <div class="notice danger" role="alert">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span><strong>Could not open</strong> · {err.type}: {err.message}</span>
    </div>
  {/if}

  <div class="go">
    <button
      type="button"
      class="btn"
      data-sc="btn-primary"
      disabled={!sel || !!dataset.opening || !!dataset.pending}
      title={!sel ? 'No dataset selected' : undefined}
      onclick={go}
    >
      Continue
    </button>
    {#if continueNote}<span class="cap">{continueNote}</span>{/if}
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
</style>
