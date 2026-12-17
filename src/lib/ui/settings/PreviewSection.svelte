<!-- Settings › Preview features (docs/contracts/url-args-viewer-ui.md §2; state/preview.svelte.ts): the muted intro, then
     a row per registered feature (name, muted one-line description, switch on the right; "Reload to apply" inline once
     a switch that needs a reload changed). None registered: "No preview features in this version". -->
<script lang="ts">
  import { preview, PREVIEW_TEXT as T } from '../../state/preview.svelte';
</script>

<section aria-labelledby="set-preview">
  <h3 id="set-preview">{T.section}</h3>
  <p class="muted">{T.intro}</p>
  {#if preview.features.length}
    <ul class="rows">
      {#each preview.features as f (f.id)}
        {@const on = preview.isOn(f.id)}
        <li class="row" data-preview-feature={f.id}>
          <div class="lines">
            <span class="name" id="pv-{f.id}">{f.name}</span>
            <span class="desc" id="pv-{f.id}-d">{f.description}</span>
            {#if preview.pendingReload(f.id)}
              <button type="button" class="reload" data-sc="link" data-preview-reload onclick={() => preview.reload()}>{T.reload}</button>
            {/if}
          </div>
          <button
            type="button"
            role="switch"
            class="sw"
            class:on
            aria-checked={on}
            aria-labelledby="pv-{f.id}"
            aria-describedby="pv-{f.id}-d"
            onclick={() => preview.set(f.id, !on)}
          >
            <span class="track" aria-hidden="true"><span class="knob"></span></span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted" data-preview-empty>{T.empty}</p>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-4);
    padding: var(--sc-s-3) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .row:last-child {
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .desc {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .reload {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .sw {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    padding: 2px 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .track {
    position: relative;
    display: block;
    width: 26px;
    height: 16px;
    box-sizing: border-box;
    border-radius: 3px;
    border: 1px solid var(--sc-field, var(--sc-line-strong));
    background: var(--sc-surface);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--sc-field, var(--sc-line-strong));
  }
  .sw.on .track {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
  }
  .sw.on .knob {
    left: 12px;
    background: var(--sc-surface);
  }
</style>
