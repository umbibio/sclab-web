<!-- Gene Expression's X (StepPanel.dc.html, Gene Expression: "X (categories, then numbers)"): the Genes tab's X, the
     dataset's categorical obs columns, then the numeric ones; no "(none)". An unset value shows the tab's default X
     (the cell plot's color column when it is a category, else the first). sclab's schema calls it "Horizontal axis"
     with numeric columns and "(none)" (the scatter of the old step), so the app draws it. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { plots } from '../../state/plots.svelte';
  import { catColumns, numColumns } from '../../state/genes';

  let { step, value, locked, onchange }: { step: string; value: unknown; locked: boolean; onchange: (v: string) => void } = $props();

  const uid = $derived(`p-${step}-time_key`.replace(/\s+/g, '_'));
  const cats = $derived(catColumns(dataset.summary));
  const nums = $derived(numColumns(dataset.summary));
  const x = $derived(typeof value === 'string' && value ? value : plots.defaultCat());
  const known = $derived(cats.includes(x) || nums.includes(x));
</script>

<div class="param">
  <label for={uid} class="lbl">X</label>
  <select id={uid} class="field mono" class:locked data-sc="field" value={x} disabled={locked} onchange={(e) => onchange(e.currentTarget.value)}>
    {#if x && !known}<option value={x}>{x}</option>{/if}
    <optgroup label="Categories">{#each cats as c (c)}<option value={c}>{c}</option>{/each}</optgroup>
    <optgroup label="Numbers">{#each nums as c (c)}<option value={c}>{c}</option>{/each}</optgroup>
  </select>
</div>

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
  .field.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
</style>
