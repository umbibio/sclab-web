<!-- Citations tab (designer's spec 2026-12-15): a toolbar ("9 references · from 6 steps", Copy all, Download with a
     menu: BibTeX (.bib), RIS (.ris)), then two sections, Methods (in order of first use in History) and Software; an
     example dataset's reference (its citation as given) before them, in a Data section. Each entry is a plain row:
     sclab's formatted reference (a "Preprint" tag after the year), its DOI or URL as a muted link,
     the "Used by" chips (a chip opens History on that row; a merged dataset's parents' runs are plain), and icon
     buttons Copy reference and Copy BibTeX, shown on hover or focus (always on touch). The Download menu follows
     FrameTools' CSV menu: arrow keys, Escape in the window capture phase, a pointer outside closes it. -->
<script lang="ts">
  import { VIEWER_TEXT } from '../../viewer/text';
  import { tick } from 'svelte';
  import type { CitationEntry } from '../../backend';
  import { CIT, citations, refLink, splitAtYear } from '../../state/citations.svelte';
  import Icon from '../Icon.svelte';

  const list = $derived(citations.list);
  const sections = $derived([
    { id: 'data', label: CIT.data, entries: citations.data },
    { id: 'methods', label: CIT.methods, entries: citations.methods },
    { id: 'software', label: CIT.software, entries: citations.software },
  ]);

  // a History row's reference link: scroll to the entry (highlighted while citations.focusKey names it)
  $effect(() => {
    const k = citations.focusKey;
    if (k && list) void tick().then(() => document.getElementById(`cite-${k}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  });

  // ---------------------------------------------------------------- Download menu

  let menuOpen = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const items = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];

  async function openMenu() {
    menuOpen = true;
    await tick();
    items()[0]?.focus();
  }
  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) trigger?.focus();
  }
  function menuKey(e: KeyboardEvent) {
    const l = items();
    const i = l.indexOf(document.activeElement as HTMLButtonElement);
    let j = -1;
    if (e.key === 'ArrowDown') j = (i + 1) % l.length;
    else if (e.key === 'ArrowUp') j = (i - 1 + l.length) % l.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = l.length - 1;
    else if (e.key === 'Tab') closeMenu(false);
    if (j >= 0) {
      e.preventDefault();
      l[j]?.focus();
    }
  }
  function download(ext: 'bib' | 'ris') {
    closeMenu(true);
    void citations.download(ext);
  }
  function docDown(e: PointerEvent) {
    if (menuOpen && !(e.target as HTMLElement | null)?.closest?.('[data-cite-dl]')) closeMenu(false);
  }
  function winKey(e: KeyboardEvent) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation();
      closeMenu(true);
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} />

{#snippet entry(e: CitationEntry)}
  {@const [head, tail] = splitAtYear(e)}
  {@const link = refLink(e)}
  <li id="cite-{e.key}" class="ref" class:hl={citations.focusKey === e.key} data-cite={e.key}>
    <div class="main">
      <p class="text">{head}{#if e.kind === 'preprint'}<span class="tag">{CIT.preprint}</span>{/if}{tail}</p>
      {#if e.used_by.length && e.used_by.every((u) => u.temporary)}<span class="tag" data-cite-temporary>{VIEWER_TEXT.temporary}</span>{/if}
      {#if link}
        <a class="link" href={link.href} target="_blank" rel="noopener">{link.text}</a>
      {/if}
      {#if e.used_by.length}
        <div class="used">
          <span class="ulabel">{CIT.usedBy}</span>
          {#each e.used_by as u, i (i)}
            {#if u.index !== null && !u.parent}
              <button type="button" class="chip" data-sc="chip" onclick={() => citations.openRow(u.index!)}>{citations.chipLabel(u)}</button>
            {:else}
              <span class="chip plain" title={u.parent ? CIT.parentTip(u.parent) : undefined}>{citations.chipLabel(u)}</span>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
    <div class="acts">
      <button type="button" class="icon" data-sc="btn-icon" aria-label={CIT.copyRef} title={CIT.copyRef} onclick={() => citations.copyEntry(e, 'text')}><Icon name="copy" size={16} /></button>
      <button type="button" class="icon" data-sc="btn-icon" aria-label={CIT.copyBib} title={CIT.copyBib} onclick={() => citations.copyEntry(e, 'bibtex')}><Icon name="code" size={16} /></button>
    </div>
  </li>
{/snippet}

<div class="bar">
  <span class="cap">{list ? CIT.summary(list.count, list.steps) : ''}</span>
  <div class="right">
    <button type="button" class="btn" data-sc="btn-secondary" disabled={!list} onclick={() => citations.copyAll()}>{CIT.copyAll}</button>
    <span class="popwrap" data-cite-dl="1">
      <button
        bind:this={trigger}
        type="button"
        class="btn"
        data-sc="btn-secondary"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={!list}
        onclick={() => (menuOpen ? closeMenu(false) : openMenu())}>{CIT.download}<Icon name="chevron-down" size={14} /></button
      >
      {#if menuOpen}
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div class="menu" role="menu" aria-label={CIT.download} bind:this={menu} onkeydown={menuKey}>
          <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => download('bib')}>{CIT.bib}</button>
          <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => download('ris')}>{CIT.ris}</button>
        </div>
      {/if}
    </span>
  </div>
</div>

{#if citations.error}
  <p class="state danger">{citations.error}</p>
{:else if list}
  {#if !citations.methods.length}
    <p class="note">{CIT.noMethods}</p>
  {/if}
  {#each sections as s (s.id)}
    {#if s.entries.length}
      <section aria-label={s.label}>
        <h3>{CIT.section(s.label, s.entries.length)}</h3>
        <ul>
          {#each s.entries as e (e.key)}
            {@render entry(e)}
          {/each}
        </ul>
      </section>
    {/if}
  {/each}
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .cap {
    flex: 1 1 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .right {
    display: flex;
    gap: var(--sc-s-2);
  }
  .popwrap {
    position: relative;
    display: flex;
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .item {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .note,
  .state {
    margin: 0;
    padding: var(--sc-s-2) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .state.danger {
    color: var(--sc-danger-ink);
  }
  h3 {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ref {
    display: flex;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    transition: background-color 0.3s;
  }
  .ref.hl {
    background: var(--sc-accent-soft);
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .text {
    margin: 0;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .tag {
    display: inline-block;
    margin: 0 var(--sc-s-1);
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    vertical-align: 1px;
  }
  .link {
    align-self: flex-start;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .used {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .ulabel {
    margin-right: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .chip {
    height: 22px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-chip-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-chip-bg);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    line-height: 20px;
    color: var(--sc-chip-ink);
  }
  button.chip {
    cursor: pointer;
  }
  button.chip:hover {
    border-color: var(--sc-chip-hover-line);
    background: var(--sc-chip-hover);
  }
  .chip.plain {
    border-style: dashed;
  }
  .acts {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    opacity: 0;
  }
  .ref:hover .acts,
  .ref:focus-within .acts {
    opacity: 1;
  }
  @media (hover: none) {
    .acts {
      opacity: 1;
    }
  }
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .icon:hover {
    background: var(--sc-surface-sunk);
    color: var(--sc-ink);
  }
</style>
