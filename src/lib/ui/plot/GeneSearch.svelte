<!-- Gene search in the plot area (LayoutB.dc.html after the selection chip; HANDOFF "Gene search in the plot area"):
     magnifier, placeholder "Gene", key hint "/" (press / outside a text field to focus it). The current tab's gene shows
     as a chip "CD3E ×" (the cell plot's gene color or a Genes tab's gene; empty on figure tabs). Empty field: "Recent"
     (up to 5 genes chosen in this session); typing: matches on the id, then the symbol, then the description (at most 8;
     rows: GeneHitText, docs/contracts/gene-names.md); "No gene
     'CD3F'". Arrows move, Enter chooses, Escape closes and clears; a press outside closes. Choosing uses the plain-click
     rule (plots.pickGene: color the cell plot; on a Genes tab change its gene; on a figure go to the main plot). -->
<script lang="ts">
  import { withKeys } from '../../util/shortcuts';
  import { isGeneSearchKey, overlayOpen } from '../../util/keys';
  import { onDestroy } from 'svelte';
  import { geneSearch, type GeneHit } from '../../state/geneSearch.svelte';
  import { plots } from '../../state/plots.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { GS_W } from '../../state/genes';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import Icon from '../Icon.svelte';
  import GeneHitText from '../common/GeneHitText.svelte';
  import { geneHitName } from '../../state/geneLabels';
  import GeneInfoNote from '../geneinfo/GeneInfoNote.svelte';
  import { geneOffer } from '../../state/geneOffer.svelte';

  let { width = GS_W }: { width?: number } = $props();

  const gene = $derived(plots.geneNow);
  const locked = $derived(!!pseudotime.drawing);
  let q = $state('');
  let open = $state(false);
  let idx = $state(0);
  let hits = $state<GeneHit[]>([]);
  let input = $state<HTMLInputElement>();
  let wrap = $state<HTMLDivElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  const qt = $derived(q.trim());
  const rows = $derived<GeneHit[]>(qt ? hits : geneSearch.recent.map((g) => geneSearch.row(g)));
  const menu = $derived(open && (rows.length > 0 || !!qt || geneOffer.show));
  const cur = $derived(Math.min(idx, Math.max(0, rows.length - 1)));

  /** the query the hits are for (they lag the field by the debounce and the search) */
  let hitsFor = '';
  /** a pending timer (the debounce); Enter typed before the hits came: choose the best match when they arrive */
  let waiting = false;
  let queued = false;

  function run(t: string) {
    waiting = false;
    const n = ++seq;
    geneSearch.search(t).then(
      (r) => {
        if (n !== seq) return;
        hits = r;
        hitsFor = t;
        idx = 0;
        const go = queued && r.length;
        queued = false;
        if (go) choose(r[0].id);
      },
      () => {
        if (n !== seq) return;
        hits = [];
        hitsFor = t;
        queued = false;
      },
    );
  }

  function type(v: string) {
    q = v;
    open = true;
    idx = 0;
    queued = false;
    hitsFor = '';
    clearTimeout(timer);
    waiting = false;
    const t = v.trim();
    if (!t) {
      hits = [];
      seq++;
      return;
    }
    waiting = true;
    timer = setTimeout(() => run(t), 120);
  }

  function choose(g: string) {
    if (!g || locked) return;
    geneSearch.chose(g);
    q = '';
    hits = [];
    open = false;
    idx = 0;
    input?.blur();
    plots.pickGene(g);
  }

  function key(e: KeyboardEvent) {
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      q = '';
      hits = [];
      open = false;
      input?.blur();
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      open = true;
      if (rows.length) idx = (cur + (k === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
    } else if (k === 'Enter') {
      e.preventDefault();
      if (!qt || hitsFor === qt) {
        if (rows.length) choose(rows[cur].id);
      } else {
        // the matches are still coming: ask for them now and choose the best one when they arrive
        queued = true;
        if (waiting) {
          clearTimeout(timer);
          run(qt);
        }
      }
    }
  }

  // "/" outside a text field focuses the search; not behind an open menu, listbox or dialog (util/keys isGeneSearchKey)
  function docKey(e: KeyboardEvent) {
    if (e.key !== '/' || !isGeneSearchKey(e, { overlay: overlayOpen(), locked })) return;
    e.preventDefault();
    input?.focus();
    open = true;
  }
  // the Color column picker's "Search genes for '…'": the text, focus and its matches
  $effect(() => {
    const a = geneSearch.asked;
    if (!a || locked) return;
    geneSearch.asked = null;
    input?.focus();
    type(a.q);
  });
  function docDown(e: PointerEvent) {
    if (open && wrap && !wrap.contains(e.target as Node)) open = false;
  }

  onDestroy(() => clearTimeout(timer));
</script>

<svelte:document onkeydown={docKey} onpointerdown={docDown} />

<div class="gs" bind:this={wrap} style="width:{width}px">
  <div class="field" class:open>
    <Icon name="search" size={16} style="flex:0 0 auto;color:var(--sc-muted)" />
    {#if gene}
      <span class="chip">
        <span class="chipname" class:mono={geneLabels.keepMono(gene)} title={geneLabels.tip(gene)}>{geneLabels.short(gene)}</span>
        <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {geneLabels.short(gene)}" title="Clear gene" disabled={locked} onclick={() => plots.clearGeneNow()}><Icon name="x" size={12} /></button>
      </span>
    {/if}
    <input
      name="gene-search"
      bind:this={input}
      type="search"
      role="combobox"
      class="q"
      aria-label="Search genes"
      aria-expanded={menu}
      aria-controls="gs-list"
      aria-autocomplete="list"
      aria-activedescendant={menu && rows.length ? `gs-opt-${cur}` : undefined}
      value={q}
      disabled={locked}
      placeholder={gene ? '' : 'Gene'}
      autocomplete="off"
      spellcheck="false"
      oninput={(e) => type(e.currentTarget.value)}
      onfocus={() => (open = true)}
      onkeydown={key}
    />
    {#if !gene && !q && !open}<kbd title={withKeys('Search genes', 'geneSearch')}>/</kbd>{/if}
  </div>
  {#if menu}
    <div id="gs-list" class="menu" role="listbox" aria-label="Genes">
      {#if !qt && rows.length}<div class="head" aria-hidden="true">Recent</div>{/if}
      {#each rows as r, i (r.id)}
        <button type="button" role="option" id="gs-opt-{i}" aria-selected={i === cur} aria-label={geneHitName(r) ?? undefined} class="row" class:on={i === cur} tabindex="-1" onpointerdown={(e) => e.preventDefault()} onclick={() => choose(r.id)}>
          <GeneHitText hit={r} />
        </button>
      {/each}
      {#if qt && !rows.length}<div class="none" role="status">No gene '{qt}'</div>{/if}
      <GeneInfoNote footer onopen={() => (open = false)} />
    </div>
  {/if}
</div>

<style>
  .gs {
    position: relative;
    flex: 0 0 auto;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 6px;
    box-sizing: border-box;
    width: 100%;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-field);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
  }
  /* one focus ring, the global one (tokens.css: 2px, offset 2px), on the box; the input's own ring and the extra
     accent border and shadow are gone (they drew a second box inside the first) */
  .field:focus-within {
    outline: 2px solid var(--sc-focus, #616b86);
    outline-offset: 2px;
  }
  .q:focus-visible {
    outline: none !important;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .q {
    flex: 1 1 auto;
    min-width: 0;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .q::-webkit-search-cancel-button {
    display: none;
  }
  kbd {
    flex: 0 0 auto;
    box-sizing: border-box;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    font-family: var(--sc-font-mono);
    font-size: 11px;
    line-height: 1;
    color: var(--sc-muted);
  }
  .chip {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 75%;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    box-sizing: border-box;
    height: 22px;
    padding: 0 2px 0 6px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .chipname {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .chipx {
    box-sizing: border-box;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .menu {
    position: absolute;
    z-index: 40;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    width: 320px;
    box-sizing: border-box;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .head {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .row.on {
    background: var(--sc-surface-sunk);
  }
  .none {
    padding: var(--sc-s-2);
    font-size: var(--sc-fs-md);
    color: var(--sc-muted);
  }
</style>
