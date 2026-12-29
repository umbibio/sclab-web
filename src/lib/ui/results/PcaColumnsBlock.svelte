<!-- Components × obs columns (docs/contracts/pca-tools.md): a grid of the first 20 components (`compact`: 10) shaded by
     strength (R² of a category, r² of a number), its header numbering every 5th and naming the one under the pointer or
     focus; then the selected component's table, strongest first, and the columns without a number. A square selects its
     component and colors the cell plot by its column. -->
<script lang="ts">
  import { isInternalColumn } from '../../internalColumns';
  import { PCA_TEXT, statValue, strength } from '../../pcs';
  import { pcaViews } from '../../state/pcaView.svelte';
  import { pickEntity, type Origin } from './actions';

  let { from = 'inspector', compact = false }: { from?: Origin; compact?: boolean } = $props();

  const s = $derived(pcaViews.summary);
  // the app's own columns are not listed
  const columns = $derived((s?.columns ?? []).filter((c) => !isInternalColumn(c.key)));
  const leftOut = $derived((s?.left_out ?? []).filter((c) => !isInternalColumn(c)));
  const across = $derived(Array.from({ length: Math.min(compact ? 10 : 20, s?.n ?? 0) }, (_, i) => i + 1));
  /** the component whose column is under the pointer or focus; 0: none */
  let hover = $state(0);
  const headText = (pc: number) => (hover ? (pc === hover ? PCA_TEXT.gridPc(pc) : '') : pc === 1 || pc % 5 === 0 ? String(pc) : '');
  const table = $derived.by(() => {
    const i = pcaViews.pc - 1;
    return [...columns].sort((a, b) => strength(b.kind, b.values[i]) - strength(a.kind, a.values[i]));
  });

  const stat = (kind: 'numeric' | 'categorical', v: number | null) => `${kind === 'numeric' ? PCA_TEXT.r : PCA_TEXT.r2} ${statValue(v)}`;
  const pick = (column: string, newTab: boolean) => pickEntity('obs', column, newTab, from);
</script>

<section aria-label={PCA_TEXT.columnsHead}>
  <h3>{PCA_TEXT.columnsHead}</h3>
  {#if s && columns.length}
    <div class="scroll">
      <div
        class="matrix"
        class:compact
        role="group"
        aria-label={PCA_TEXT.grid}
        style="grid-template-columns: minmax({compact ? 0 : 64}px, 120px) repeat({across.length}, 14px)"
        onpointerleave={() => (hover = 0)}
        onfocusout={() => (hover = 0)}
      >
        <span class="corner">{PCA_TEXT.grid}</span>
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        {#each across as pc (pc)}<span class="pcn sc-num" class:on={pc === pcaViews.pc} class:hl={pc === hover} data-head={pc} onpointerenter={() => (hover = pc)}><span class="pct">{headText(pc)}</span></span>{/each}
        {#each columns as c (c.key)}
          <span class="rowname" title={c.key}>{c.key}</span>
          {#each across as pc (pc)}
            <button
              type="button"
              class="sq"
              class:on={pc === pcaViews.pc}
              class:hl={pc === hover}
              data-sc="btn-icon"
              title="{c.key} · PC {pc} · {stat(c.kind, c.values[pc - 1])}"
              aria-label="{c.key} · PC {pc} · {stat(c.kind, c.values[pc - 1])}"
              onpointerenter={() => (hover = pc)}
              onfocus={() => (hover = pc)}
              onclick={(e) => {
                pcaViews.select(pc);
                pick(c.key, e.ctrlKey || e.metaKey);
              }}><span class="shade" style="opacity:{strength(c.kind, c.values[pc - 1])}"></span></button
            >
          {/each}
        {/each}
      </div>
    </div>
    {#if compact && s.n > 10}<p class="muted">{PCA_TEXT.gridFirst}</p>{/if}
    <table>
      <thead>
        <tr><th>{PCA_TEXT.column}</th><th>{PCA_TEXT.type}</th><th class="n">{PCA_TEXT.r}</th><th class="n">{PCA_TEXT.r2}</th></tr>
      </thead>
      <tbody>
        {#each table as c (c.key)}
          <tr>
            <td><button type="button" class="link" data-sc="link" title={c.key} onclick={(e) => pick(c.key, e.ctrlKey || e.metaKey)}>{c.key}</button></td>
            <td>{c.kind === 'numeric' ? PCA_TEXT.number : PCA_TEXT.category}</td>
            <td class="n sc-num">{c.kind === 'numeric' ? statValue(c.values[pcaViews.pc - 1]) : ''}</td>
            <td class="n sc-num">{c.kind === 'categorical' ? statValue(c.values[pcaViews.pc - 1]) : ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  {#if leftOut.length}<p class="muted" title={leftOut.join(', ')}>{PCA_TEXT.leftOut(leftOut.length)}</p>{/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .scroll {
    overflow-x: auto;
  }
  .matrix {
    display: grid;
    gap: 1px;
    align-items: center;
    width: max-content;
    padding-right: var(--sc-s-3);
  }
  .matrix.compact {
    width: auto;
  }
  .corner,
  .rowname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-right: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
  }
  .corner,
  .pcn {
    color: var(--sc-muted);
  }
  .pcn {
    font-size: var(--sc-fs-sm);
    min-height: 1lh;
    display: flex;
    justify-content: center;
  }
  /* wider than its column: the pointer goes through to the column under it */
  .pct {
    white-space: nowrap;
    pointer-events: none;
  }
  .pcn.hl,
  .pcn.on {
    color: var(--sc-ink);
    font-weight: var(--sc-fw-semibold);
  }
  .sq {
    position: relative;
    width: 14px;
    height: 14px;
    padding: 0;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-xs);
    background: var(--sc-surface);
    cursor: pointer;
    overflow: hidden;
  }
  .sq.on {
    border-color: var(--sc-ink);
  }
  .sq.hl {
    border-color: var(--sc-accent-9);
  }
  .shade {
    position: absolute;
    inset: 0;
    background: var(--sc-accent-11);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: var(--sc-fs-sm);
  }
  th {
    padding: var(--sc-s-half) var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
    color: var(--sc-muted);
    font-weight: var(--sc-fw-medium);
    text-align: left;
  }
  th:not(:first-child) {
    width: 64px;
  }
  td {
    padding: var(--sc-s-half) var(--sc-s-1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .n {
    text-align: right;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    cursor: pointer;
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
</style>
