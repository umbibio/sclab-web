<!-- History tab (Secondary.dc.html): one row per run. Cancelled and failed runs are muted rows with a status tag and no
     restore-point icon. The archive icon marks the last successful row before the latest restore point (its state). -->
<script lang="ts">
  import { tick } from 'svelte';
  import { KernelBackend } from '../../backend/kernel/client';
  import { CIT, citations } from '../../state/citations.svelte';
  import { dataset, sourceName } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';
  import { historyRows } from './historyRows';
  import { LAB } from '../../state/labStrings';
  import { files } from '../../state/files.svelte';
  import ViewsLink from '../results/ViewsLink.svelte';

  // library files show their current names: the library of the backend in use
  $effect(() => {
    void runtime.backend;
    void files.load();
  });

  const loadParams = $derived.by(() => {
    const src = dataset.source;
    const name = !src ? (dataset.summary?.name ?? '') : src.kind !== 'url' ? sourceName(src) : src.url.replace(/^[a-z]+:\/\//i, '');
    // the layer roles chosen at open: "pbmc.h5ad · analyze with logcounts · raw counts: counts"
    const open = dataset.summary?.expression?.open;
    return open ? `${name} · ${open.text}` : name;
  });

  const rows = $derived(
    historyRows({
      entries: dataset.summary?.history ?? [],
      attempts: steps.attempts,
      load: dataset.summary ? { params: loadParams, secs: dataset.openSecs, shape: dataset.openShape } : null,
      label: (s, slot, slotLabel) => steps.historyLabel(s, slot, slotLabel),
      duration: (i) => steps.duration(i),
      shapeAfter: (i) => steps.shapeAfter(i),
      paired: (i) => steps.paired(i),
      root: runtime.backend instanceof KernelBackend ? runtime.backend.root : null,
      restorePointAt: steps.restorePointAt,
    }),
  );

  // a Citations chip: scroll to the run's row (highlighted while citations.focusRow names it)
  $effect(() => {
    const i = citations.focusRow;
    if (i !== null) void tick().then(() => document.getElementById(`hist-e${i}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  });
</script>

<table aria-label="Step history">
  <colgroup>
    <col style="width: 40px" />
    <col style="width: 150px" />
    <col />
    <col style="width: 116px" />
    <col style="width: 80px" />
    <col style="width: 140px" />
  </colgroup>
  <thead>
    <tr>
      <th class="r">#</th>
      <th>Step</th>
      <th>Parameters</th>
      <th>Status</th>
      <th class="r">Time</th>
      <th class="r">Shape after</th>
    </tr>
  </thead>
  <tbody>
    {#each rows as r (r.id)}
      {@const refs = r.index !== null ? (citations.byRow.get(r.index) ?? []) : []}
      <tr id="hist-{r.id}" data-sc="row" class:muted={r.status !== 'success'} class:pair={r.pair} class:hl={r.index !== null && citations.focusRow === r.index}>
        <td class="r n">{r.n}</td>
        <td class="step">
          {#if r.pair}<span class="corner" role="img" aria-label="Same job as the row above" title="Same job as the row above"><Icon name="corner-down-right" size={14} /></span>{/if}{#if r.outside}<span class="outside" role="img" aria-label={LAB.outsideStep}><Icon name="triangle-alert" size={14} /></span>{/if}{r.step}
          {#if r.rp}
            <span class="rp" role="img" aria-label="Restore point" title="Restore point"><Icon name="archive" size={14} /></span>
          {/if}
          {#if r.index !== null}<ViewsLink entry={r.index} />{/if}
        </td>
        <td class="params">
          {#each r.parts as part, j (j)}{#if part.mono || part.muted || part.title}<span class:mono={part.mono} class:muted={part.muted} title={part.title}>{part.text}</span>{:else}{part.text}{/if}{/each}
          {#if r.outside}<span class="nrepro">{LAB.notReproducible}</span>{/if}
          {#if refs.length}
            <span class="refs"
              >{CIT.refs}
              {#each refs as e, j (e.key)}{#if j}{' · '}{/if}<button type="button" class="ref" data-sc="link" onclick={() => citations.openEntry(e.key)}>{CIT.short(e)}</button>{/each}</span
            >
          {/if}
        </td>
        <td class="stat">
          <span class="badge {r.status}" title={r.error ?? undefined}>
            <StatusIcon st={r.status === 'success' ? 'ok' : r.status === 'failed' ? 'failed' : 'cancelled'} size={14} />{r.status === 'cancelled' ? 'canceled' : r.status}
          </span>
        </td>
        <td class="r" title={r.at || undefined}>{r.time}</td>
        <td class="r">{r.shape}</td>
      </tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: var(--sc-fs-md);
    font-variant-numeric: tabular-nums;
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-2);
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    text-align: left;
    color: var(--sc-muted);
  }
  td {
    padding: 6px var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    vertical-align: middle;
  }
  tbody tr:first-child td,
  tbody tr.pair td {
    border-top: 0;
  }
  .r {
    text-align: right;
  }
  .n {
    color: var(--sc-muted);
  }
  tr.muted {
    color: var(--sc-muted);
  }
  .step {
    font-weight: var(--sc-fw-semibold);
  }
  tr.pair .step {
    font-weight: var(--sc-fw-medium);
  }
  .corner {
    display: inline-flex;
    vertical-align: middle;
    margin-right: var(--sc-s-1);
    color: var(--sc-muted);
  }
  .outside {
    display: inline-flex;
    vertical-align: middle;
    margin-right: var(--sc-s-1);
    color: var(--sc-warn);
  }
  .nrepro {
    display: block;
    margin-top: 2px;
    font-family: var(--sc-font-ui);
    color: var(--sc-muted);
  }
  .rp {
    display: inline-flex;
    vertical-align: middle;
    margin-left: var(--sc-s-1);
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .params .muted {
    color: var(--sc-muted);
  }
  .params {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
  tr.hl td {
    background: var(--sc-accent-soft);
  }
  .refs {
    display: block;
    margin-top: 2px;
    font-family: var(--sc-font-ui);
    color: var(--sc-muted);
  }
  .ref {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    cursor: pointer;
  }
  .ref:hover {
    color: var(--sc-link-hover);
    text-decoration: underline;
  }
  .stat {
    padding-top: var(--sc-s-1);
    padding-bottom: var(--sc-s-1);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 24px;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .badge.success {
    background: var(--sc-ok-soft);
    color: var(--sc-ok-ink);
  }
  .badge.cancelled,
  .badge.stopped {
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .badge.failed {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
</style>
