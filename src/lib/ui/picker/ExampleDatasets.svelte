<!-- The picker's "Example datasets" (docs/contracts/examples-ui.md): the deploy's examples (demo/demo.json) as hairline
     rows. Line 1: the name and, muted, "2,700 × 32,738 · 5 MB" (download size); line 2, muted: "10x Genomics · CC BY
     4.0". A secondary Open on the right; the whole row opens it (state/examples.svelte.ts: the usual progress, no size
     check). Above 5, the first 5 and "Show all". A failed download: "Can't download PBMC 3k · <detail>" with Retry. No
     demo.json: no section. An unknown `?demo=<id>` scrolls here. -->
<script lang="ts">
  import { examples, EX_TEXT as T } from '../../state/examples.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import type { Example } from '../../examples';
  import Icon from '../Icon.svelte';

  let el = $state<HTMLElement>();
  const busy = $derived(examples.busy);

  $effect(() => {
    if (examples.reveal && el) {
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      examples.reveal = false;
    }
  });

  /** the row and its Open / Retry (their clicks reach the row) */
  function pick(e: Example) {
    if (!busy) void examples.open(e);
  }
</script>

{#if examples.list.length}
  <section class="examples" id="example-datasets" aria-label={T.section} data-examples bind:this={el}>
    <h2 class="panel-title">{T.section}</h2>
    <ul>
      {#each examples.shown as e (e.id)}
        {@const err = examples.error?.id === e.id ? examples.error.text : ''}
        <!-- the whole row opens it; keyboard users have its button -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <li class="row" class:off={busy} data-example={e.id} aria-busy={examples.opening === e.id} onclick={() => pick(e)}>
          <div class="lines">
            <span class="l1"><span class="name">{e.name}</span><span class="muted">{T.facts(e)}</span></span>
            <span class="l2 muted">{T.credit(e)}</span>
            {#if err}
              <span class="err" role="alert">
                <Icon name="x" size={16} style="color:var(--sc-danger);flex:0 0 auto;margin-top:2px" />
                <span class="err-text">{err}</span>
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-example-act="retry" disabled={busy} title={datasets.loadingNow || undefined}>{T.retry}</button>
              </span>
            {/if}
          </div>
          {#if !err}
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-example-act="open" disabled={busy} title={datasets.loadingNow || undefined}>{T.open}</button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if examples.more}
      <button type="button" class="all" data-sc="link" data-example-act="all" onclick={() => (examples.all = true)}>{T.showAll}</button>
    {/if}
  </section>
{/if}

<style>
  .examples {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    scroll-margin-top: var(--sc-s-4);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
    cursor: pointer;
  }
  .row:first-child {
    border-top: 0;
  }
  .row.off {
    cursor: default;
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .l1 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--sc-s-2);
  }
  .name {
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .muted {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .err {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger);
  }
  .err-text {
    flex: 1 1 auto;
    min-width: 0;
    line-height: var(--sc-lh-body);
  }
  .all {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
</style>
