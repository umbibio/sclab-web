<!-- The column picker (docs/contracts/datasets-page.md; a 560 px dialog over the dataset view): a table's columns, nothing
     ticked (an earlier "Add on open" choice comes back ticked). A column already in the dataset is off ("in dataset");
     with other values it offers an opt-in Replace. Footer: Cancel + Attach N columns (open) / Add on open · N columns
     (not open; Clear choice). State: datasetsPage.picker. -->
<script lang="ts">
  import { DSP_TEXT as T } from '../../storage/records';
  import { datasetsPage as dp } from '../../state/datasetsPage.svelte';

  const p = $derived(dp.picker!);
  const go = $derived(dp.pickerGo);
</script>

<div class="scrim" role="presentation">
  <div class="dialog" role="dialog" aria-modal="true" aria-label={T.pickerTitle(p.name)} data-dsp-picker>
    <h2 class="ell" title={T.pickerTitle(p.name)}>{T.pickerTitle(p.name)}</h2>
    {#if p.error}
      <p class="amber">{p.error}</p>
    {:else if p.data}
      <div class="meta">
        {#if p.data.matched}<span class="muted">{T.pickerMatch(p.data.matched, p.data.total)}</span>{:else}<span class="amber">{T.pickerNone}</span>{/if}
        <span class="grow"></span>
        <button type="button" class="link" data-sc="link" onclick={() => dp.selectNew()}>{T.selectNew}</button>
        <button type="button" class="link" data-sc="link" onclick={() => dp.clearPicks()}>{T.clear}</button>
      </div>
      <ul class="cols" role="list">
        {#each p.data.columns as c (c.name)}
          {@const on = p.ticked.includes(c.name)}
          <li class="col" data-dsp-col={c.name}>
            <input type="checkbox" name="pick-{c.name}" aria-label={c.name} checked={on} disabled={!dp.pickable(c.name)} onchange={() => dp.toggleCol(c.name)} />
            <span class="mono ell" title={c.name}>{c.name}</span>
            <span class="type">{c.type}</span>
            <span class="muted ell grow" title={c.samples.join(', ')}>{c.samples.join(', ')}</span>
            {#if c.in_dataset}
              <span class="muted small">{T.inDataset}</span>
              {#if c.differs}
                <label class="rep"><input type="checkbox" name="replace-{c.name}" checked={p.replace.includes(c.name)} onchange={() => dp.toggleReplace(c.name)} />{T.replaceCol}</label>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="muted">…</p>
    {/if}
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (dp.picker = null)}>{T.cancel}</button>
      {#if go}<button type="button" class="btn" data-sc="btn-primary" aria-disabled={go.off} data-dsp-picker-go onclick={() => void dp.confirmPicker()}>{go.label}</button>{/if}
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim);
  }
  .dialog {
    width: 560px;
    max-width: calc(100vw - var(--sc-s-8));
    max-height: calc(100vh - var(--sc-s-12));
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-5);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-3);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  p {
    margin: 0;
  }
  .meta {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
  .grow {
    flex: 1 1 auto;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .cols {
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--sc-line-soft);
  }
  .col {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 36px;
    border-bottom: 1px solid var(--sc-line-soft);
    min-width: 0;
  }
  .mono {
    flex: 0 1 auto;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .type {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1-5);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
  }
  .ell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--sc-muted);
  }
  .small {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
  }
  .amber {
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
  }
  .rep {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-2);
  }
</style>
