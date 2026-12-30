<!-- Gene Expression's Gene (StepPanel.dc.html, Gene): a search over the genes ("Search 18,210 genes"; geneSearch.svelte:
     the id, then the symbol, then the description, as the plot controls' gene search); picking a hit sets the value, shown as a chip with a clear button (× empties the
     value and goes back to the search). The step's schema has the genes as options; rpc
     leaves them out of panel_state, so they don't travel on every refresh. -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { onDestroy } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { geneSearch, type GeneHit } from '../../state/geneSearch.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import Icon from '../Icon.svelte';
  import GeneHitText from '../common/GeneHitText.svelte';
  import { geneHitName } from '../../state/geneLabels';

  let { step, label, value, locked, onchange }: { step: string; label: string; value: unknown; locked: boolean; onchange: (v: string) => void } = $props();

  const uid = $derived(`p-${step}-gene_input`.replace(/\s+/g, '_'));
  const gene = $derived(typeof value === 'string' ? value.split(' ')[0] : '');
  const n = $derived(dataset.summary?.n_vars ?? 0);

  let q = $state('');
  let editing = $state(false);
  let hits = $state<GeneHit[]>([]);
  let active = $state(0);
  let open = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  /** the input shows the chosen gene unless the user is typing */
  const shown = $derived(editing ? q : gene);

  function search(text: string) {
    q = text;
    editing = true;
    clearTimeout(timer);
    const t = text.trim();
    if (!t) {
      hits = [];
      open = false;
      return;
    }
    timer = setTimeout(async () => {
      const k = ++seq;
      try {
        const found = await geneSearch.search(t);
        if (k !== seq) return;
        hits = found;
        active = 0;
        open = true;
      } catch {
        if (k === seq) hits = [];
      }
    }, 150);
  }

  function choose(g: string) {
    onchange(g);
    editing = false;
    q = '';
    hits = [];
    open = false;
  }

  let input: HTMLInputElement | undefined = $state();
  function clear() {
    onchange('');
    q = '';
    editing = true;
    queueMicrotask(() => input?.focus());
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault();
      open = true;
      active = (active + 1) % hits.length;
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault();
      active = (active - 1 + hits.length) % hits.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hits[active]) choose(hits[active].id);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      open = false;
    }
  }

  function blur() {
    setTimeout(() => {
      open = false;
      editing = false; // a search not picked leaves the gene as it was
    }, 150);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<div class="param">
  {#if gene && !editing}
    <!-- the chosen gene is plain text (not labelable): the heading names the chip through aria-labelledby -->
    <span id="{uid}-label" class="lbl">{label}</span>
    <span class="chip" role="group" aria-labelledby="{uid}-label">
      <span class="chiptxt" class:mono={geneLabels.keepMono(gene)} title={geneLabels.tip(gene)}>{geneLabels.short(gene)}</span>
      <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear {geneLabels.short(gene)}" title="Clear" disabled={locked} onclick={clear}><Icon name="x" size={14} /></button>
    </span>
  {:else}
  <label for={uid} class="lbl">{label}</label>
  <span class="searchwrap">
    <input
      bind:this={input}
      id={uid}
      type="search"
      class="field search mono"
      class:locked
      data-sc="field"
      placeholder={n ? `Search ${fmtCount(n, 'gene')}` : 'Search genes'}
      autocomplete="off"
      role="combobox"
      aria-expanded={open && hits.length > 0}
      aria-controls="{uid}-hits"
      aria-autocomplete="list"
      value={shown}
      disabled={locked}
      oninput={(e) => search(e.currentTarget.value)}
      onkeydown={key}
      onblur={blur}
    />
    <Icon name="search" size={14} class="sicon" />
    {#if open && q.trim()}
      <div class="hits" id="{uid}-hits" role="listbox" aria-label="Genes">
        {#each hits as g, i (g.id)}
          <button
            type="button"
            role="option"
            data-sc="row"
            class="hit"
            aria-selected={i === active}
            onpointerdown={(e) => e.preventDefault()}
            aria-label={geneHitName(g) ?? undefined}
            onclick={() => choose(g.id)}><GeneHitText hit={g} /></button
          >
        {:else}
          <span class="nohit">No match</span>
        {/each}
      </div>
    {/if}
  </span>
  {/if}
</div>

<style>
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    box-sizing: border-box;
    height: var(--sc-h-sm);
    padding: 0 28px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiptxt {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .chipx {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    box-sizing: border-box;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .chipx:hover:not(:disabled) {
    background: var(--sc-surface-2);
    color: var(--sc-ink);
  }
  .searchwrap {
    position: relative;
    display: block;
  }
  .searchwrap :global(.sicon) {
    position: absolute;
    left: 9px;
    top: 9px;
    pointer-events: none;
    color: var(--sc-muted);
  }
  .search {
    padding-left: 30px;
    box-sizing: border-box;
  }
  .field.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
  .hits {
    position: absolute;
    z-index: 5;
    top: calc(100% + var(--sc-s-1));
    left: 0;
    right: 0;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .hit {
    display: flex;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    text-align: left;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .hit[aria-selected='true'] {
    background: var(--sc-accent-soft);
  }
  .nohit {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
