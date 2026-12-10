<!-- The backend switch's asks (LayoutB.dc.html dsDlg beswitch / befall, SizeCheck embedded): the move confirm ("pbmc
     moves to the kernel · about 240 MB", Cancel / Switch), the fallback ("Couldn't move pbmc · <reason>": Reopen from
     source and replay N steps, or Switch without it / Export…), and the browser's size verdict of the moved file.
     state/backendSwitch.svelte.ts has the words; Escape, the close button or Cancel change nothing. -->
<script lang="ts">
  import { backendSwitch } from '../../state/backendSwitch.svelte';
  import { gb, WASM_LIMIT } from '../../sizing';
  import Icon from '../Icon.svelte';

  const view = $derived(backendSwitch.view);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && view) {
      e.preventDefault();
      e.stopPropagation();
      backendSwitch.cancelDialog();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if view}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-be-dlg-title" tabindex="-1" style="width:{view.width}px">
      <div class="head">
        <h2 id="sc-be-dlg-title" title={view.title}>{view.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => backendSwitch.cancelDialog()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {#if view.verdict}
        {@const v = view.verdict}
        <div class="verdict" class:warn={v.level === 'warn'} class:over={v.level === 'over'}>
          <Icon name={v.level === 'over' ? 'circle-x' : 'triangle-alert'} size={16} />
          <strong>{v.head}</strong>
        </div>
        <dl class="items">
          {#each v.items as it (it.name)}<dt>{it.name}</dt><dd>{it.text}</dd>{/each}
          <dt>{v.memLabel}</dt><dd>{v.memValue}</dd>
        </dl>
        <p class="note">Checked against Python in this browser · {gb(WASM_LIMIT)}</p>
      {:else}
        <p class="body">{view.line}</p>
        {#each view.notes as note (note)}
          <p class="note">
            {#if note === 'Checking source…'}<Icon name="loader-circle" size={14} spin style="color:var(--sc-run);vertical-align:-2px" />{/if}
            {note}
            {#if view.links?.[note]}
              {@const l = view.links[note]}
              <button type="button" class="link" data-sc="link" onclick={l.run}>{l.label}</button>
            {/if}
          </p>
        {/each}
      {/if}
      <div class="foot">
        {#each view.buttons as b (b.label)}
          {#if b.style === 'primary'}
            <button type="button" class="btn" data-sc="btn-primary" disabled={b.disabled} bind:this={primary} onclick={b.run}>{b.label}</button>
          {:else}
            <button type="button" class="btn" data-sc={b.style === 'danger' ? 'btn-danger' : 'btn-secondary'} disabled={b.disabled} onclick={b.run}>{b.label}</button>
          {/if}
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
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
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0;
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .verdict {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    margin: var(--sc-s-4) var(--sc-s-4) 0;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
  }
  .verdict.warn {
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .verdict.over {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .items {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: var(--sc-s-1) var(--sc-s-3);
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-4) 0;
    font-size: var(--sc-fs-sm);
  }
  .items dt {
    color: var(--sc-muted);
  }
  .items dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
