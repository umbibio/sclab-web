<!-- "Not enough kernel memory" (design 2026-12-10): an open, a load or a merge's preview needs more than a Jupyter kernel
     has free (its limit minus the datasets live in it). Body "pbmc-big needs about 6.2 GB · 2.4 GB free", then a checklist
     of the other live datasets (name, size, " · Modified"); a checked Modified row says "Changes are lost · export first"
     with an Export… link (the dataset becomes current, the Export dialog opens). Cancel, and the primary "Unload and
     open", enabled once the checked rows free enough ("Unload 2 and open · frees 4.1 GB"). state/datasets.svelte.ts has
     the words (LIVE_TEXT). -->
<script lang="ts">
  import { datasets, LIVE_TEXT } from '../../state/datasets.svelte';
  import { gb } from '../../sizing';
  import Icon from '../Icon.svelte';

  const a = $derived(datasets.memAsk);
  const rows = $derived(a ? datasets.memRows() : []);
  const plan = $derived(datasets.memPlan);

  function toggle(id: string) {
    if (!a) return;
    a.sel = { ...a.sel, [id]: !a.sel[id] };
  }

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.cancelMemory();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a && plan}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-mem-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-mem-dlg-title">{LIVE_TEXT.memTitle}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => datasets.cancelMemory()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body">{LIVE_TEXT.memLine(a.name, a.need, a.free)}</p>
      <div class="rows" role="group" aria-label="Datasets in kernel memory">
        {#each rows as d (d.id)}
          {@const mod = datasets.editOf(d) === 'Modified'}
          {@const on = !!a.sel[d.id]}
          <label class="row">
            <input name="mem-unload-{d.id}" type="checkbox" checked={on} disabled={a.busy} onchange={() => toggle(d.id)} />
            <span class="text">
              <span class="name">{d.name}</span>
              <span class="sub">{gb(d.bytes)}{mod ? ' · Modified' : ''}</span>
              {#if on && mod}
                <span class="lost"
                  >{LIVE_TEXT.memLost}
                  <button type="button" class="link" data-sc="link" onclick={() => void datasets.openExport(d.id)}>Export…</button></span
                >
              {/if}
            </span>
          </label>
        {/each}
      </div>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => datasets.cancelMemory()}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-primary" disabled={!plan.enough || a.busy} onclick={() => void datasets.confirmMemory()}>{plan.label}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 460px;
    max-width: calc(100% - 32px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) var(--sc-s-2);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .rows {
    display: flex;
    flex-direction: column;
    padding: 0 var(--sc-s-3);
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    cursor: pointer;
  }
  .row input {
    margin-top: 2px;
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    font-weight: var(--sc-fw-medium);
    overflow-wrap: anywhere;
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .lost {
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .link {
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    font: inherit;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
    text-decoration: underline;
    cursor: pointer;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
