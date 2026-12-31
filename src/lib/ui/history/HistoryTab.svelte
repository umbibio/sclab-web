<!-- History tab (Secondary.dc.html): one row per run. Cancelled and failed runs are muted rows with a status tag and no
     restore-point icon. The archive icon marks the last successful row before the latest restore point (its state).
     After a start over (docs/contracts/start-over.md) the earlier History follows in the collapsed group "Before start
     over" (not saved with the dataset); Restore on one of its rows goes back to it, undoing the start over. -->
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
  import { datasets } from '../../state/datasets.svelte';
  import { startOver } from '../../state/startOver.svelte';
  import { SO_TEXT } from '../../state/startOver';
  import { isUmapPair } from '../../state/umapDims';
  import { DET_TEXT, detGroup, isDetPair } from '../../state/doubletMulti';
  import { geneInfoGroupLabel, isGeneInfoPair } from '../../state/geneInfoRecords';
  import { genomeShort } from '../../geneInfoGenomes';
  import { genomeStore } from '../../state/genomes.svelte';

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
      group: (i) => steps.groupOf(i),
      root: runtime.backend instanceof KernelBackend ? runtime.backend.root : null,
      restorePointAt: steps.restorePointAt,
    }),
  );

  // the History before the last start over: its rows as they were (Restore on those after the file's own)
  const before = $derived(steps.beforeOf(datasets.currentId));
  const beforeRows = $derived.by(() => {
    const g = before;
    if (!g) return [];
    return historyRows({
      entries: g.entries,
      attempts: g.attempts,
      load: dataset.summary ? { params: loadParams, secs: dataset.openSecs, shape: dataset.openShape } : null,
      label: (s, slot, slotLabel) => steps.historyLabel(s, slot, slotLabel),
      duration: (i) => g.runInfo[i]?.secs,
      shapeAfter: (i) => g.runInfo[i]?.shape,
      paired: (i) => !!g.pairs[i] && (isUmapPair(g.entries[i - 1], g.entries[i]) || isDetPair(g.entries, i, (j) => !!g.pairs[j]) || isGeneInfoPair(g.entries, i, (j) => !!g.pairs[j])),
      group: (i) => {
        const gr = detGroup(g.entries, i, (j) => !!g.pairs[j]);
        const label = steps.historyLabel(g.entries[i].step, g.entries[i].slot, g.entries[i].slot_label);
        return gr.length ? DET_TEXT.group(label, gr) : geneInfoGroupLabel(g.entries, i, (j) => !!g.pairs[j], label, (c) => genomeShort(genomeStore.reg, c));
      },
      root: runtime.backend instanceof KernelBackend ? runtime.backend.root : null,
      restorePointAt: g.snapId ? g.snapAt : null,
    });
  });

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
        <td class="r n sc-num">{r.n}</td>
        <td class="step" title={r.group || undefined}>
          {#if r.pair}<span class="corner" role="img" aria-label={r.group || 'Same job as the row above'} title={r.group || 'Same job as the row above'}><Icon name="corner-down-right" size={14} /></span>{/if}{#if r.outside}<span class="outside" role="img" aria-label={LAB.outsideStep}><Icon name="triangle-alert" size={14} /></span>{/if}{r.step}
          {#if r.rp}
            <span class="rp" role="img" aria-label="Restore point" title="Restore point"><Icon name="archive" size={14} /></span>
          {/if}
          {#if r.index !== null}<ViewsLink entry={r.index} />{/if}
        </td>
        <td class="params">
          {#each r.parts as part, j (j)}{#if part.br}<br />{:else if part.mono || part.muted || part.title}<span class:mono={part.mono} class:muted={part.muted} title={part.title}>{part.text}</span>{:else}{part.text}{/if}{/each}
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
        <td class="r sc-num" title={r.at || undefined}>{r.time}</td>
        <td class="r sc-num">{r.shape}</td>
      </tr>
    {/each}
  </tbody>
  {#if before}
    <tbody class="before" data-so="before">
      <tr class="ghead">
        <td colspan="6">
          <button type="button" class="gtoggle" data-sc="row" aria-expanded={startOver.beforeOpen} title={SO_TEXT.beforeTip} onclick={() => (startOver.beforeOpen = !startOver.beforeOpen)}>
            <Icon name={startOver.beforeOpen ? 'chevron-down' : 'chevron-right'} size={14} />{SO_TEXT.before}
          </button>
        </td>
      </tr>
      {#if startOver.beforeOpen}
        {#each beforeRows as r (r.id)}
          <tr data-sc="row" class="old" class:muted={r.status !== 'success'} class:pair={r.pair}>
            <td class="r n sc-num">{r.n}</td>
            <td class="step" title={r.group || undefined}>
              {#if r.pair}<span class="corner" role="img" aria-label={r.group || 'Same job as the row above'} title={r.group || 'Same job as the row above'}><Icon name="corner-down-right" size={14} /></span>{/if}{#if r.outside}<span class="outside" role="img" aria-label={LAB.outsideStep}><Icon name="triangle-alert" size={14} /></span>{/if}{r.step}
              {#if r.rp}
                <span class="rp" role="img" aria-label="Restore point" title="Restore point"><Icon name="archive" size={14} /></span>
              {/if}
              {#if r.index !== null && r.index >= dataset.openHistLen && r.status === 'success'}
                <button type="button" class="btn btn-sm restore" data-sc="btn-ghost" data-so="restore" disabled={steps.busy} onclick={() => startOver.restore(r.index!)}>{SO_TEXT.restore}</button>
              {/if}
            </td>
            <td class="params">
              {#each r.parts as part, j (j)}{#if part.br}<br />{:else if part.mono || part.muted || part.title}<span class:mono={part.mono} class:muted={part.muted} title={part.title}>{part.text}</span>{:else}{part.text}{/if}{/each}
            </td>
            <td class="stat">
              <span class="badge {r.status}" title={r.error ?? undefined}>
                <StatusIcon st={r.status === 'success' ? 'ok' : r.status === 'failed' ? 'failed' : 'cancelled'} size={14} />{r.status === 'cancelled' ? 'canceled' : r.status}
              </span>
            </td>
            <td class="r sc-num" title={r.at || undefined}>{r.time}</td>
            <td class="r sc-num">{r.shape}</td>
          </tr>
        {/each}
      {/if}
    </tbody>
  {/if}
</table>

<style>
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: var(--sc-fs-md);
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
  tbody.before tr.ghead td {
    padding: 0;
    border-top: 1px solid var(--sc-line);
  }
  .gtoggle {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: var(--sc-surface-2);
    font: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
    text-align: left;
    cursor: pointer;
  }
  tr.old {
    color: var(--sc-ink-2);
  }
  .restore {
    margin-left: var(--sc-s-2);
    vertical-align: middle;
  }
  .badge.failed {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
</style>
