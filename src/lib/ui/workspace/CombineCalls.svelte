<!-- Doublet Detection's "Combine calls" area (StepPanel.dc.html `combine`), under the step's actions and Run area: the rule,
     the methods as checkbox chips (every method listed; one not run yet is disabled, "Not run yet"), Combine and Drop
     doublets (danger; the count in its tooltip). Disabled while a job runs, in view only, while the step is not ok or
     before a method has run, with the reason under the buttons; after a combine, "Combined: 312 doublets (any of 2 methods)".
     State: state/doublets, what it shows: state/combine. -->
<script lang="ts">
  import { COMBINE_TITLE } from '../../state/combine';
  import { doublets } from '../../state/doublets.svelte';

  const v = $derived(doublets.view);
  const kind = $derived(v?.off ? (v.methods.every((m) => !m.ran) ? 'disabled' : 'locked') : 'normal');
</script>

{#if v}
  <div class="combine" role="group" aria-label={COMBINE_TITLE}>
    <h4>{COMBINE_TITLE}</h4>
    <div class="param">
      <label for="combine-rule" class="lbl">Rule</label>
      <select
        id="combine-rule"
        class="field {kind}"
        data-sc="field"
        value={v.rule}
        disabled={v.off}
        onchange={(e) => doublets.setRule(e.currentTarget.value)}
      >
        {#each v.ruleOptions as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
      </select>
      {#if v.ruleHint}<span class="cap">{v.ruleHint}</span>{/if}
    </div>
    <div class="param">
      <span class="lbl" id="combine-methods">Methods</span>
      <div class="chips" role="group" aria-labelledby="combine-methods">
        {#each v.methods as m (m.name)}
          <label data-sc="chip" class="chip {m.ran ? kind : 'disabled'}" class:on={m.on} title={m.tip || undefined}>
            <input name="combine-method-{m.name}" type="checkbox" checked={m.on} disabled={m.off} onchange={(e) => doublets.toggleMethod(m.name, e.currentTarget.checked)} />
            {m.name}
          </label>
        {/each}
      </div>
    </div>
    <div class="actions">
      <button type="button" class="btn" data-sc="btn-secondary" disabled={!v.canCombine} title={v.combineTip || undefined} onclick={() => void doublets.combine()}>Combine</button>
      {#if v.dropShown}
        <button type="button" class="btn" data-sc="btn-danger" disabled={!v.canDrop} title={v.dropTip || undefined} onclick={() => void doublets.drop()}>Drop doublets</button>
      {/if}
    </div>
    {#if v.reason}
      <p class="cap">{v.reason}</p>
    {:else if v.okLine}
      <p class="ok" role="status">{v.okLine}</p>
    {/if}
  </div>
{/if}

<style>
  .combine {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding-top: var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  h4 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .cap {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  p.cap {
    margin: 0;
  }
  .ok {
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ok-ink);
  }
  .field.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
  .field.disabled {
    background: var(--sc-surface-sunk);
    border-color: var(--sc-line);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line-strong);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    cursor: pointer;
    white-space: nowrap;
  }
  .chip input {
    margin: 0;
    width: 14px;
    height: 14px;
    accent-color: var(--sc-ink);
  }
  .chip.normal.on {
    background: var(--sc-ink);
    border-color: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .chip.normal.on input {
    accent-color: var(--sc-on-accent);
  }
  .chip.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    cursor: not-allowed;
  }
  .chip.locked.on {
    font-weight: var(--sc-fw-semibold);
  }
  .chip.disabled {
    background: var(--sc-surface-sunk);
    border-color: var(--sc-line);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .actions {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
</style>
