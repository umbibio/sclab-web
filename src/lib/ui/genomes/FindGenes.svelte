<!-- "Find genes ›" in the gene set dialog, above the Genes box (HANDOFF "Find genes in the gene set dialog"): the field,
     the ID / Name / Description chips, Regex and ?, then the count line, All · None, the matches (200, then Show all) and
     "Add N genes". Only the rows in view are drawn (and the list's tab stop); the columns keep the widths of the widest
     IDs and names of all matches. State: d.find (state/geneFind.svelte.ts); rules: src/lib/geneFind.ts. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { CHECK_ALL_TEXT } from '../../checkAll';
  import { BROAD_OVER, drawnRows, FIND_FIELDS, markParts, SHOWN, widest, type Ranges } from '../../geneFind';
  import { REF_TEXT as T } from '../../references';
  import { findSection } from '../../state/geneFind.svelte';
  import type { SetDraft } from '../../state/genomesPage.svelte';
  import Icon from '../Icon.svelte';
  import { windowOf } from '../results/views/virtual';
  import AllNone from '../workspace/AllNone.svelte';

  /** the list's height (its max-height) and a row's (--sc-h-sm, as the density sets it) */
  const LIST_H = 280;
  const ROW_H = 28;

  let { d }: { d: SetDraft } = $props();
  const id = $props.id();
  const f = $derived(d.find);
  const open = $derived(findSection.open);

  const table = $derived(f.table);
  const tableState = $derived(f.tableState);
  const result = $derived(f.result);
  const rows = $derived(result.kind === 'rows' ? result.rows : []);
  const shown = $derived(f.showAll ? rows : rows.slice(0, SHOWN));
  const inSet = $derived(f.inSet);
  const picked = $derived(f.picked.length);
  /** the matches not in the set yet */
  const free = $derived(rows.length - inSet.size);
  /** All · None's view of the boxes: whether some are off, whether some are on */
  const checks = $derived([...(picked < free ? [{ on: false }] : []), ...(picked ? [{ on: true }] : [])]);
  /** the list's one tab stop */
  let cur = $state(0);
  const stop = $derived(cur < shown.length ? cur : 0);
  let list = $state<HTMLElement>();
  let scrollTop = $state(0);
  let rowH = $state(ROW_H);
  const drawn = $derived(drawnRows(shown.length, windowOf(shown.length, scrollTop, LIST_H, rowH), stop));
  /** a name's width in the list's font (set once the list is there) */
  let measure = $state.raw<(s: string) => number>();
  let measured = '';
  /** the texts the ID and name columns are sized by (IDs are monospace: the longest) */
  const sizes = $derived.by(() => {
    if (result.kind !== 'rows') return { ids: [], names: [] };
    const t = result.table;
    return { ids: widest(t.ids, rows, 1, (s) => s.length), names: widest(t.names, rows, 8, measure) };
  });
  let box = $state<HTMLElement>();
  let field = $state<HTMLInputElement>();
  let fileInput = $state<HTMLInputElement>();

  $effect(() => {
    const find = d.find;
    return () => find.dispose();
  });
  // the component's table (read, loaded or changed): searched again
  $effect(() => {
    if (!open) return;
    void table;
    void d.tablePath;
    untrack(() => f.sync());
  });

  // the matches go (Escape clears the field) while one of their controls has the focus: the field takes it
  $effect.pre(() => {
    if (rows.length) return;
    untrack(() => {
      const at = box && document.activeElement;
      if (at && box?.contains(at) && at.closest('[data-find-list], [data-find-results]')) field?.focus();
    });
  });
  // other matches (or the list drawn anew): from the top
  $effect(() => {
    void rows;
    const el = list;
    untrack(() => {
      cur = 0;
      scrollTop = 0;
      if (!el) return;
      el.scrollTop = 0;
      const css = getComputedStyle(el);
      rowH = parseFloat(css.getPropertyValue('--sc-h-sm')) || ROW_H;
      const font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const ctx = font === measured ? null : document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      ctx.font = measured = font;
      measure = (s) => ctx.measureText(s).width;
    });
  });

  /** the row becomes the tab stop (so it is drawn), then takes the focus, which scrolls to it */
  async function focusRow(at: number) {
    if (at < 0 || at >= shown.length) return;
    cur = at;
    await tick();
    list?.querySelector<HTMLInputElement>(`[data-at="${at}"] input`)?.focus();
  }
  function move(e: KeyboardEvent, at: number) {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    void focusRow(at + step);
  }
  async function showAll() {
    const next = shown.length;
    void f.listAll();
    await tick();
    await focusRow(next);
  }
  function pickFile() {
    const file = fileInput?.files?.[0];
    if (fileInput) fileInput.value = '';
    if (file) void d.loadTable(file);
  }
</script>

{#snippet marked(text: string, ranges: Ranges | undefined)}{#each markParts(text, ranges) as part, k (k)}{#if k % 2}<mark>{part}</mark>{:else}{part}{/if}{/each}{/snippet}

<div class="find" bind:this={box} data-find-genes>
  <button type="button" class="disc" aria-expanded={open} data-find-toggle onclick={() => findSection.set(!open)}><span id="{id}-label">{T.findGenes}</span><Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} /></button>
  {#if open}
    <div class="line">
      <input bind:this={field} class="field q" data-sc="field" type="text" name="find-genes" spellcheck="false" autocomplete="off" aria-labelledby="{id}-label" data-find-field placeholder={f.regex ? T.findRegexPlaceholder : T.findPlaceholder} value={f.query} oninput={(e) => f.setQuery(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), f.run())} />
      <span class="chips">
        {#each FIND_FIELDS as k (k)}
          <button type="button" class="chip" data-sc="chip" data-find-chip={k} aria-pressed={f.fields[k]} aria-disabled={f.fields[k] && FIND_FIELDS.filter((x) => f.fields[x]).length === 1 ? true : undefined} onclick={() => f.toggleField(k)}>{T.findFields[k]}</button>
        {/each}
        <button type="button" class="chip regex" data-sc="chip" data-find-chip="regex" aria-pressed={f.regex} onclick={() => f.toggleRegex()}>{T.findRegex}</button>
        <span class="help">
          <button type="button" class="icon-btn q-help" data-sc="btn-icon" aria-labelledby="{id}-help" data-find-help onclick={(e) => e.currentTarget.focus()}><Icon name="circle-help" size={16} /></button>
          <span class="tip" role="tooltip" id="{id}-help">
            {#each f.regex ? [T.findRegexPlaceholder] : T.findHelp as l (l)}<span>{l}</span>{/each}
          </span>
        </span>
      </span>
    </div>

    {#if tableState === 'missing'}
      <div class="state">
        <span class="mut" role="status" data-find-no-table>{T.noGeneTable(d.componentName)}</span>
        {#if d.canLoadTable}
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-find-load disabled={d.loadingTable} onclick={() => fileInput?.click()}>{T.loadGeneTable}</button>
          <input bind:this={fileInput} class="hidden" type="file" name="find-gene-table" accept=".tsv,.txt,.tab,.gtf,.gff,.gff3,.gz" onchange={pickFile} />
        {/if}
      </div>
    {:else if table}
      <p class="count" class:warn={rows.length > BROAD_OVER} class:mut={rows.length <= BROAD_OVER} role="status" data-find-count>
        {#if result.kind === 'quote'}{T.unclosedQuote}
        {:else if result.kind === 'invalid'}{T.invalidPattern(result.reason)}
        {:else if result.kind === 'stopped'}{T.searchStopped}
        {:else if result.kind === 'empty'}{f.busy ? '' : T.genesIn(table.ids.length, d.componentName)}
        {:else if !rows.length}{T.noMatch}
        {:else if rows.length > BROAD_OVER}{T.matchesBroad(rows.length)}
        {:else}{T.matches(rows.length, inSet.size)}{/if}
      </p>
      {#if result.kind === 'rows' && rows.length}
        <div class="allrow" data-find-results>
          <span class="mut sc-num" data-find-picked>{CHECK_ALL_TEXT.count(picked, free)}</span>
          <AllNone label={T.genesLabel} {checks} onset={(on) => f.setAll(on)} />
        </div>
        <div class="list" role="group" aria-labelledby="{id}-label" bind:this={list} onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)} data-find-list>
          <div class="row sizer" aria-hidden="true">
            <span></span>
            <span class="gid mono">{#each sizes.ids as s, k (k)}<span>{s}</span>{/each}</span>
            <span class="nm">{#each sizes.names as s, k (k)}<span>{s}</span>{/each}</span>
            <span></span>
            <span class="tag">{inSet.size ? T.inSet : ''}</span>
          </div>
          <div class="rows" role="list" aria-labelledby="{id}-label">
            {#each drawn.rows as r (shown[r.at])}
              {@const i = shown[r.at]}
              {@const at = r.at}
              {@const have = inSet.has(i)}
              {@const m = result.marks(at)}
              {@const desc = result.table.descs?.[i] ?? ''}
              {#if r.gap}<div class="pad" role="presentation" style:height="{r.gap * rowH}px"></div>{/if}
              <div class="item" role="listitem" aria-setsize={rows.length} aria-posinset={at + 1} data-at={at}>
                <label class="row" data-find-row={i} data-in-set={have ? '' : undefined}>
                  <input type="checkbox" name="find-gene-{i}" data-sc="check" checked={have || !f.unchecked.has(i)} aria-disabled={have ? true : undefined} tabindex={at === stop ? 0 : -1} onfocus={() => (cur = at)} onkeydown={(e) => move(e, at)} onclick={(e) => have && e.preventDefault()} onchange={() => !have && f.toggle(i)} />
                  <span class="gid mono" title={result.table.ids[i]}>{@render marked(result.table.ids[i], m.id)}</span>
                  <span class="nm" title={result.table.names[i]}>{@render marked(result.table.names[i], m.name)}</span>
                  <span class="desc" title={desc || undefined}>{@render marked(desc, m.desc)}</span>
                  <span class="tag">{have ? T.inSet : ''}</span>
                </label>
              </div>
            {/each}
            {#if drawn.tail}<div class="pad" role="presentation" style:height="{drawn.tail * rowH}px"></div>{/if}
          </div>
          {#if rows.length > shown.length}
            <button type="button" class="more" data-find-all onclick={() => void showAll()}>{T.showAllRows(rows.length)}</button>
          {/if}
        </div>
        <div class="addrow" data-find-results>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-find-add disabled={!picked || f.busy} onclick={() => f.add()}>{T.addGenes(picked)}</button>
          <span class="mut" role="status" data-find-added>{f.added ? T.addedGenes(f.added) : ''}</span>
        </div>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .find {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .disc {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .q {
    flex: 1 1 240px;
    width: auto;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .chip {
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-full);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .chip[aria-pressed='true'] {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
    color: var(--sc-on-primary);
  }
  .regex {
    margin-left: var(--sc-s-1);
  }
  .help {
    position: relative;
    display: inline-flex;
  }
  .q-help {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
  }
  .tip {
    position: absolute;
    top: 100%;
    right: 0;
    z-index: 5;
    display: none;
    flex-direction: column;
    gap: var(--sc-s-half);
    width: max-content;
    max-width: 280px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    pointer-events: none;
  }
  .help:hover .tip,
  .help:focus-within .tip {
    display: flex;
  }
  .state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
  }
  .hidden {
    display: none;
  }
  .count {
    margin: 0;
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
  .mut {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  .allrow {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  /* one grid, the rows on its columns: the ID and name columns as wide as their longest text listed */
  .list {
    display: grid;
    grid-template-columns: auto fit-content(24ch) fit-content(16ch) minmax(0, 1fr) auto;
    grid-auto-rows: max-content;
    align-content: start;
    column-gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    max-height: 280px;
    overflow: auto;
    scrollbar-gutter: stable;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
  }
  .rows,
  .item,
  .row,
  .pad {
    grid-column: 1 / -1;
  }
  .rows,
  .item,
  .row {
    display: grid;
    grid-template-columns: subgrid;
  }
  .row {
    align-items: center;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    cursor: pointer;
  }
  /* no height of its own: only its texts' widths count */
  .sizer {
    height: 0;
    visibility: hidden;
  }
  .sizer > span {
    height: 0;
    overflow: hidden;
  }
  .sizer span span {
    display: block;
  }
  .row[data-in-set] {
    cursor: default;
  }
  .row input {
    margin: 0;
    accent-color: var(--sc-ink);
  }
  .row input[aria-disabled='true'] {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .gid,
  .nm,
  .desc {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .desc,
  .tag {
    color: var(--sc-muted);
  }
  mark {
    border-radius: var(--sc-r-xs);
    background: var(--sc-accent-soft);
    color: inherit;
  }
  .more {
    grid-column: 1 / -1;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .addrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
</style>
