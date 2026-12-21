<!-- The hint after Attach Metadata (docs/contracts/make-categorical.md): a muted info line under the step's strip for
     each column it added that looks like categories (up to 3, then "+2 more", which expands): "cluster looks like
     categories · Make categorical" (the action is the inline link), each with a × that dismisses it for that column.
     The lines stay until dismissed, acted on or the step runs again. State: state/columns.svelte.ts (hint). -->
<script lang="ts">
  import { HINT_DISMISS, hintLine, hintMore, MAKE_LABEL } from '../../state/columns';
  import { columns } from '../../state/columns.svelte';
  import { steps } from '../../state/steps.svelte';
  import { tables } from '../../state/tables.svelte';
  import Icon from '../Icon.svelte';

  // the obs list of Columns says which still look like categories
  $effect(() => {
    void tables.dataId();
    void steps.busy;
    void steps.attached;
    columns.ensureHint();
  });

  const h = $derived(columns.hint());
  const off = $derived(columns.makeOff('obs'));
</script>

{#if h.lines.length}
  <div class="hints" role="group" aria-label="Make categorical">
    {#each h.lines as name (name)}
      <div class="hint" data-hint={name}>
        <Icon name="info" size={14} style="flex:0 0 auto;margin-top:1px" />
        <span class="text"
          >{hintLine(name)} · <button type="button" class="link" data-sc="link" disabled={!!off} title={off || undefined} onclick={() => void columns.startMake('obs', name)}>{MAKE_LABEL}</button></span
        >
        <button type="button" data-sc="btn-icon" class="x" aria-label="{HINT_DISMISS} {name}" title={HINT_DISMISS} onclick={() => columns.dismissHint(name)}><Icon name="x" size={14} /></button>
      </div>
    {/each}
    {#if h.more}
      <button type="button" class="more link" data-sc="link" data-hint-more onclick={() => columns.expandHint()}>{hintMore(h.more)}</button>
    {/if}
  </div>
{/if}

<style>
  .hints {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
  }
  .hint {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .link:disabled {
    color: var(--sc-muted);
    cursor: not-allowed;
  }
  .more {
    align-self: flex-start;
    margin-left: calc(14px + var(--sc-s-2));
  }
  .x {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-muted);
    cursor: pointer;
  }
</style>
