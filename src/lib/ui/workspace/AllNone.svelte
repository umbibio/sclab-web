<!-- "All · None" at the right of a checkbox group's label line: two quiet link buttons, each off when it would change
     nothing (aria-disabled, not disabled: the pressed button keeps the focus). One onset per click. -->
<script lang="ts">
  import { canSetAll, CHECK_ALL_TEXT as T, pressAll, type CheckState } from '../../checkAll';

  let { label, checks, onset }: { label: string; checks: CheckState[]; onset: (on: boolean) => void } = $props();
</script>

<span class="allnone">
  <button type="button" class="lnk" data-sc="link" aria-label={T.selectAll(label)} aria-disabled={canSetAll(checks, true) ? undefined : true} onclick={() => pressAll(checks, true, onset)}>{T.all}</button>
  <span aria-hidden="true">·</span>
  <button type="button" class="lnk" data-sc="link" aria-label={T.clear(label)} aria-disabled={canSetAll(checks, false) ? undefined : true} onclick={() => pressAll(checks, false, onset)}>{T.none}</button>
</span>

<style>
  .allnone {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: baseline;
    gap: var(--sc-s-1);
    margin-left: auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    white-space: nowrap;
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .lnk[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
