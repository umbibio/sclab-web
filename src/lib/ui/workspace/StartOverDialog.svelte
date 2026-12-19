<!-- Start over (docs/contracts/start-over.md), from the dataset menu's and History's "Start over…": "Start over from the
     original file?", the body "pbmc-12k reopens as first opened · 8,057 × 18,210"; Cell columns Keep some | Clear all
     (when there are columns added or changed since open); Keep some: the groups Yours (checked) and From steps (not),
     each with All / None, a filter field above 12 columns, "Keeps 3 columns", and when cells were dropped "1,240 dropped
     cells come back · kept columns are empty for them". Muted footer note; Cancel and Start over (primary). State:
     state/startOver.svelte.ts. -->
<script lang="ts">
  import { startOver, type SoGroup, type StartOverForm } from '../../state/startOver.svelte';
  import { SO_TEXT as T } from '../../state/startOver';

  let { form: f }: { form: StartOverForm } = $props();

  let dlg = $state<HTMLDivElement | null>(null);
  $effect(() => dlg?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    startOver.close();
  }

  const groups: [SoGroup, string][] = [
    ['yours', T.yours],
    ['steps', T.steps],
  ];
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  <div bind:this={dlg} class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-so-title" aria-describedby="sc-so-body" tabindex="-1">
    <div class="head">
      <h2 id="sc-so-title">{T.title}</h2>
    </div>
    <div class="body">
      <p id="sc-so-body" class="lead" data-so="body">{f.body}</p>

      {#if f.hasColumns}
        <div class="sec" data-so="columns">
          <div role="radiogroup" aria-label={T.columns} class="row">
            <span class="rlabel">{T.columns}</span>
            <div class="seg">
              <button type="button" role="radio" data-sc="seg" aria-checked={f.mode === 'keep'} class:on={f.mode === 'keep'} onclick={() => (f.mode = 'keep')}>{T.keepSome}</button>
              <button type="button" role="radio" data-sc="seg" aria-checked={f.mode === 'clear'} class:on={f.mode === 'clear'} onclick={() => (f.mode = 'clear')}>{T.clearAll}</button>
            </div>
          </div>

          {#if f.mode === 'keep'}
            {#if f.showFilter}
              <input
                name="so-filter"
                type="search"
                class="field"
                data-sc="field"
                placeholder={T.filter}
                aria-label={T.filter}
                autocomplete="off"
                value={f.filter}
                oninput={(e) => (f.filter = e.currentTarget.value)}
              />
            {/if}
            <div class="list">
              {#each groups as [g, label] (g)}
                {@const cols = g === 'yours' ? f.yours : f.steps}
                {#if cols.length}
                  {@const shown = f.shown(g)}
                  <div class="group" role="group" aria-label={label} data-so="group-{g}">
                    <div class="ghead">
                      <span class="gname">{label}</span>
                      <span class="grow"></span>
                      <button type="button" class="btn btn-sm" data-sc="btn-ghost" aria-label="{label} · {T.all}" onclick={() => f.setGroup(g, true)}>{T.all}</button>
                      <button type="button" class="btn btn-sm" data-sc="btn-ghost" aria-label="{label} · {T.none}" onclick={() => f.setGroup(g, false)}>{T.none}</button>
                    </div>
                    {#each shown as c (c)}
                      <label class="crow">
                        <input type="checkbox" name="so-col-{g}" value={c} checked={f.isOn(c)} onchange={(e) => f.toggle(c, e.currentTarget.checked)} />
                        <span class="cname mono">{c}</span>
                      </label>
                    {:else}
                      <p class="hint empty">{T.noMatch}</p>
                    {/each}
                  </div>
                {/if}
              {/each}
            </div>
            <p class="hint" role="status" data-so="summary">{f.summary}</p>
          {/if}
          {#if f.droppedLine}<p class="hint" data-so="dropped">{f.droppedLine}</p>{/if}
        </div>
      {/if}
    </div>
    <div class="foot">
      <p class="hint note" data-so="note">{T.note}</p>
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => startOver.close()}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!!startOver.block} title={startOver.block || undefined} onclick={() => void startOver.run()}>{T.run}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 72px 0 var(--sc-s-6);
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 480px;
    max-width: calc(100% - 32px);
    flex: 0 0 auto;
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
    padding: var(--sc-s-3) var(--sc-s-4);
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
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .lead {
    margin: 0;
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-body);
  }
  .sec {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .rlabel {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: inline-flex;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    padding: 0 var(--sc-s-3);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .list {
    max-height: 260px;
    overflow-y: auto;
    scrollbar-gutter: stable;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
  }
  .group + .group {
    border-top: 1px solid var(--sc-line);
  }
  .ghead {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2) 0 var(--sc-s-3);
    background: var(--sc-surface-2);
  }
  .gname {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .grow {
    flex: 1 1 auto;
  }
  .crow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    cursor: pointer;
    color: var(--sc-ink);
  }
  .cname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .hint {
    margin: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .empty {
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .note {
    flex: 1 1 auto;
    min-width: 0;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
</style>
