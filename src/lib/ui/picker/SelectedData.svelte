<!-- Selected data (Picker.dc.html aside): what Continue opens, then the opening progress.
     The mock's next screen is the size check, which is not built; Continue opens the dataset directly. -->
<script lang="ts">
  import { clock, fmtDuration, fmtSize } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { FMT_LONG, formatOf, picker } from '../../state/picker.svelte';
  import { runtime, toErrorInfo, type ErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import CompactStrip from '../boot/CompactStrip.svelte';
  import type { StripModel } from '../boot/bootModel';

  let loadError = $state<ErrorInfo | null>(null);

  const sel = $derived.by(() => {
    const src = picker.source;
    if (!src) return null;
    if (src.kind === 'url') {
      const fmt = picker.parts.fmt || 'h5ad';
      return {
        name: picker.parts.name,
        rows: [
          { label: 'Source', value: picker.parts.host, mono: true },
          { label: 'Format', value: FMT_LONG[fmt], mono: false },
          { label: 'Size', value: picker.urlSize, mono: true },
          { label: 'Cells × genes', value: 'Known after reading', mono: false },
        ],
        note: 'Python reads the whole file into browser memory.',
      };
    }
    const fmt = formatOf(src.file.name) || 'h5ad';
    return {
      name: src.file.name,
      rows: [
        { label: 'Source', value: 'This computer', mono: false },
        { label: 'Format', value: FMT_LONG[fmt], mono: false },
        { label: 'Size', value: fmtSize(src.file.size), mono: true },
        { label: 'Cells × genes', value: 'Known after reading', mono: false },
      ],
      note: 'Copied into browser memory.',
    };
  });

  const noSelText = $derived.by(() => {
    if (picker.tab === 'local') return 'No file chosen.';
    if (!picker.urlText.trim()) return 'No dataset selected.';
    if (picker.parts.ok && picker.checks.some((c) => c.st === 'todo') && !picker.checks.some((c) => c.st === 'failed'))
      return 'Check the URL first.';
    return 'URL not usable. Fix the failed checks.';
  });

  const continueNote = $derived(
    !sel ? '' : runtime.status === 'failed' ? 'Retry under Browser runtime, then continue.' : runtime.status === 'booting' ? 'Opens when Python is ready.' : '',
  );

  const strip = $derived.by((): StripModel | null => {
    const o = dataset.opening;
    if (!o) return null;
    if (o.waiting) return { tone: 'run', shape: 'running', title: 'Waiting for Python', detail: o.name, bar: 'ind' };
    const pct = o.total ? Math.round(((o.done ?? 0) / o.total) * 100) : undefined;
    return {
      tone: 'run',
      shape: 'running',
      title: o.label || 'Reading dataset',
      measure: pct !== undefined ? `${pct}%` : fmtDuration(clock.since(o.startedAt)),
      detail: o.lastLine || (o.total ? `${fmtSize(o.done ?? 0)} of ${fmtSize(o.total)}` : o.name),
      bar: pct !== undefined ? 'det' : 'ind',
      pct,
    };
  });

  const err = $derived(loadError ?? dataset.error);

  async function go() {
    const src = picker.source;
    if (!src || dataset.opening) return;
    loadError = null;
    try {
      await dataset.open(src);
      steps.reset();
      await steps.load();
      ui.section = 'analyze';
      ui.screen = 'workspace';
    } catch (e) {
      if (!dataset.error) loadError = toErrorInfo(e);
    }
  }
</script>

<aside class="sel" aria-label="Selected data">
  <h2 class="panel-title">Selected data</h2>
  {#if !sel}
    <p class="muted">{noSelText}</p>
  {:else}
    <strong class="name mono">{sel.name}</strong>
    <span class="mode">Compute path</span>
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
      <span><strong>Could not open.</strong> {err.type}: {err.message}</span>
    </div>
  {/if}

  <div class="go">
    <button
      type="button"
      class="btn"
      data-sc="btn-primary"
      disabled={!sel || !!dataset.opening}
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
