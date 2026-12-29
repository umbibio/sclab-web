<!-- The dataset view's Summary tab (docs/contracts/datasets-page.md): Overview (Status with raw, Size, Source, Last
     opened), Lineage (the chain, Show all: the tree), Inputs (merged only; Split… waits for sclab's split_by_input), Attachable tables (Attach… open,
     Choose columns… not open; "Add on open" lines; the status's action at the bottom when not open). -->
<script lang="ts">
  import { DSP_TEXT as T, statusTags } from '../../storage/records';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import Icon from '../Icon.svelte';

  let { row }: { row: DsRow } = $props();
  const chain = $derived(dp.chain(row));
  const tree = $derived(dp.treeOpen ? dp.tree(row) : []);
  const inputs = $derived(dp.inputs(row));
  const tables = $derived(dp.attachable(row));
  const pend = $derived(dp.pending(row));
  const act = $derived(dp.action(row));
  const isOpen = $derived(row.status === 'open');
  const banner = $derived(dp.noData(row));
</script>

<div class="form">
  <section class="sec" aria-labelledby="dsv-ov">
    <h2 id="dsv-ov">{T.overview}</h2>
    <div class="irow">
      <span class="lab">{T.status}</span>
      <span class="val">
        {#if row.raw}<span class="raw" title={T.rawTip}>{T.raw}</span>{/if}
        {#each statusTags(row.status, row.unsavedShown) as t (t.label)}<span class="tag tag-{t.kind}">{t.label}</span>{/each}
      </span>
    </div>
    {#each dp.overview(row) as o (o.label)}
      <div class="irow">
        <span class="lab">{o.label}</span>
        <span class="val ell" class:muted={o.muted} title={o.value}>{o.value}</span>
      </div>
    {/each}
  </section>

  <section class="sec" aria-labelledby="dsv-lin" data-dsv-lineage>
    <div class="h2row">
      <h2 id="dsv-lin">{T.lineage}</h2>
    </div>
    {#if !chain.length}
      <p class="muted">{T.noRelated}</p>
    {:else}
      <p class="chain">
        {#each chain as step, i (i)}
          {#if i}<span class="arrow" aria-hidden="true">→</span>{/if}
          <span class="node">
            {#each step as n, j (n.id)}
              {#if j}<span>,</span>{/if}
              {#if n.cur}<strong>{n.name}</strong>
              {:else if n.listed}<button type="button" class="link name" data-sc="link" onclick={() => dp.show(n.id)}>{n.name}</button>
              {:else}<span>{n.name}</span>{/if}
              {#if n.note}<span class="muted">({n.note})</span>{/if}
            {/each}
          </span>
        {/each}
      </p>
      <!-- Show all: the whole family below the chain -->
      <button type="button" class="link self-start" data-sc="link" aria-expanded={dp.treeOpen} onclick={() => (dp.treeOpen = !dp.treeOpen)}>{dp.treeOpen ? T.hide : T.showAll}</button>
    {/if}
    {#if chain.length && dp.treeOpen}
      <ul class="tree" role="list" aria-label={T.tree}>
        {#each tree as n (n.id)}
          <li class="tnode" style:padding-left="calc({n.depth} * var(--sc-s-5))">
            {#if n.depth}<span class="muted" aria-hidden="true">└</span>{/if}
            {#if n.cur}<strong>{n.name}</strong>
            {:else if n.listed}<button type="button" class="link name" data-sc="link" onclick={() => dp.show(n.id)}>{n.name}</button>
            {:else}<span>{n.name}</span>{/if}
            {#if n.note}<span class="muted">{n.note}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if inputs.length}
    <section class="sec" aria-labelledby="dsv-in" data-dsv-inputs>
      <div class="h2row">
        <h2 id="dsv-in">{T.inputs}</h2>
      </div>
      {#each inputs as x (x.id)}
        <div class="trow">
          {#if x.listed}<button type="button" class="link name" data-sc="link" onclick={() => dp.show(x.id)}>{x.name}</button>{:else}<span>{x.name}</span>{/if}
          <span class="muted">{x.note}</span>
          <span class="grow"></span>
          {#if x.cells != null}<span class="muted sc-num">{T.cells(x.cells)}</span>{/if}
        </div>
      {/each}
    </section>
  {/if}

  <section class="sec" aria-labelledby="dsv-att" data-dsv-tables>
    <div class="h2row">
      <h2 id="dsv-att">{T.attachable}</h2>
      {#if isOpen}<button type="button" class="link" data-sc="link" onclick={() => void dp.openAttach(row)}>{T.openAttach}</button>{/if}
    </div>
    {#if !tables.length}
      <p class="muted">{T.noTables}</p>
    {:else}
      {#each tables as t (t.path)}
        {@const meta = dp.tableMeta(t)}
        <div class="trow" data-dsv-table={t.name}>
          <span class="ell tname" title={t.path}>{t.name}</span>
          {#if meta}<span class="muted ell" title={meta}>· {meta}</span>{/if}
          <span class="grow"></span>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => void dp.openPicker(row, t)}>{row.current ? T.attachBtn : T.chooseBtn}</button>
        </div>
      {/each}
    {/if}
    {#if !isOpen}
      <div class="onopen" data-dsv-onopen>
        {#if !pend.length && tables.length}
          <p class="muted">{T.noColumnsChosen}{#if tables[0]}&nbsp;<button type="button" class="link" data-sc="link" onclick={() => void dp.openPicker(row, tables[0])}>{T.chooseBtn}</button>{/if}</p>
        {:else}
          {#each pend as p (p.path)}
            <p class="muted">{p.text} <button type="button" class="link" data-sc="link" onclick={() => void dp.openPicker(row, p)}>{T.change}</button></p>
          {/each}
        {/if}
        {#if !banner}<button type="button" class="btn btn-sm" data-sc="btn-primary" data-dsv-summary-act disabled={dp.loadOff(row)} title={dp.loadOff(row) ? row.placeTag : undefined} onclick={act.run}>{act.label}</button>{/if}
      </div>
    {/if}
  </section>
</div>

<style>
  .btn-sm {
    font-size: var(--sc-fs-sm);
  }
  .link.self-start {
    align-self: flex-start;
    font-size: var(--sc-fs-sm);
  }
  .form {
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-6);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .h2row {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-3);
    padding-bottom: var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .sec > h2 {
    padding-bottom: var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .irow {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: center;
    min-height: var(--sc-h-sm);
  }
  .lab {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .val {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-1-5);
    min-width: 0;
  }
  .ell {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--sc-muted);
  }
  p {
    margin: 0;
  }
  .raw {
    display: inline-flex;
    align-items: center;
    height: 18px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .tag {
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .tag-open {
    padding: var(--sc-s-half) var(--sc-s-2);
    border-radius: var(--sc-r-full);
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
    font-weight: var(--sc-fw-medium);
  }
  .tag-stored {
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-full);
    color: var(--sc-muted);
  }
  .tag-unsaved {
    color: var(--sc-ink-2);
  }
  .tag-muted {
    color: var(--sc-muted);
  }
  .tag-warn {
    color: var(--sc-warn-ink);
  }
  .chain {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1) var(--sc-s-2);
    line-height: var(--sc-lh-body);
  }
  .node {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1);
  }
  .arrow {
    color: var(--sc-muted);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .tree {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .tnode {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-1-5);
  }
  .trow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 40px;
    padding: 0 var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
    min-width: 0;
  }
  .tname {
    font-weight: var(--sc-fw-medium);
  }
  .grow {
    flex: 1 1 auto;
  }
  .onopen {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-2);
  }
</style>
