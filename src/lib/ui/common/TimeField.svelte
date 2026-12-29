<!-- The Time field (time-and-pca-steps §0): a select of the columns with a time record, each "pseudotime · periodic",
     real time with its length and unit ("real_time · 24 h · periodic"). The caller passes the columns it accepts; with
     none the select is off and shows `none`. -->
<script lang="ts">
  import type { TimeRecord } from '../../backend';
  import { TIME_TEXT, timeOptionLabel } from '../../timeGenes';

  let {
    id,
    times,
    value,
    disabled = false,
    none = TIME_TEXT.none,
    onchange,
  }: { id: string; times: readonly TimeRecord[]; value: unknown; disabled?: boolean; none?: string; onchange: (column: string) => void } = $props();

  const cur = $derived(typeof value === 'string' && times.some((t) => t.column === value) ? value : '');
</script>

<div class="fld">
  <label class="lbl" for={id}>{TIME_TEXT.label}</label>
  <select {id} name={id} class="field" data-sc="field" value={cur} disabled={disabled || !times.length} onchange={(e) => onchange(e.currentTarget.value)}>
    {#if !cur}<option value="" disabled>{times.length ? '' : none}</option>{/if}
    {#each times as t (t.column)}<option value={t.column}>{timeOptionLabel(t)}</option>{/each}
  </select>
</div>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lbl {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
</style>
