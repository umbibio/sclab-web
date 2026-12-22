<!-- The Datasets page (docs/contracts/datasets-files-pages.md §1): the memory line on top ("2.1 of 4.0 GB", Memory
     settings), a table of the datasets held (Name with "Open" on the current one, Cells × genes, Memory, Genome, Steps,
     Restore points, Saved, Location), a row's ⋯ menu, and the selected row's details on the right (360 px; selected-
     state redesign in docs/contracts/dataset-switcher.md): the name with Rename, the status line, the action bar
     (Open or Load, Save…, Export…, ⋯ with Duplicate, Start over…, Unload, Remove; what doesn't apply is hidden), then
     the sections Dataset info, Genome, Source, Recent steps. A checkbox column: with rows checked the header turns
     into the bulk bar ("2 selected", Merge datasets…, Unload, Remove, Clear selection) and the panel into the summary.
     Duplicate asks first over 80 % of the memory limit (a bar inside the header). No dataset: "No datasets open" with Open…. The details panel's "Dataset
     info" (title, the checklist chip, "Edit…") opens the Info sub-page (docs/contracts/dataset-info.md; DatasetInfoPage)
     in the page's place. State: state/datasetsPage.svelte.ts; the actions are the switcher's
     (state/datasets.svelte.ts). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { MEM_REFRESH_MS, nearLimit, sizeText, usageShare, usageText } from '../../memory';
  import { fmtInt } from '../../state/clock.svelte';
  import { tagText, tagTip } from '../../organisms';
  import { tagName, tagNames } from '../../state/genomes.svelte';
  import { DS_TEXT as T } from '../../pages';
  import { datasets, nameError, type DsRecord } from '../../state/datasets.svelte';
  import { datasetsPage as dp, type DsMenuItem } from '../../state/datasetsPage.svelte';
  import { memoryPage as mp } from '../../state/memoryPage.svelte';
  import { glossaryEntry } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';
  import GenomesDialog from '../files/GenomesDialog.svelte';
  import { countText, INFO_TEXT as IT } from '../../datasetInfo';
  import { dataset } from '../../state/dataset.svelte';
  import { datasetOrg } from '../../state/organism.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import DatasetInfoPage from './DatasetInfoPage.svelte';
  import InfoChip from './InfoChip.svelte';
  import BrowserCopies from './BrowserCopies.svelte';
  import { backingTag } from '../../storage/backing';
  import Icon from '../Icon.svelte';

  const r = $derived(mp.report);
  const used = $derived(r?.used ?? null);
  const limit = $derived(r?.limit ?? null);
  const pct = $derived(Math.round(usageShare(used, limit) * 100));
  const warn = $derived(nearLimit(used, limit));
  const list = $derived(datasets.list);
  const sel = $derived(dp.selected);
  const nChecked = $derived(dp.checkedRecs.length);
  const bb = $derived(dp.bulkBlock);

  // are the listed datasets' browser copies and local files still there?
  onMount(() => void datasets.checkBacking());

  // the memory figures: on open, then every 10 s while the page is visible
  // the open dataset's guessed genome (its Genome cell)
  $effect(() => {
    void dataset.summary;
    void datasetOrg.refresh();
  });
  $effect(() => {
    void mp.refresh();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void mp.refresh();
    }, MEM_REFRESH_MS);
    return () => clearInterval(timer);
  });

  // the current dataset's info (the Genome column, the details panel): read again whenever the dataset changes
  $effect(() => {
    void dataset.summary;
    void dsInfo.ensure();
  });

  let askBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => askBtn?.focus());
  let renameEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (renameEl) {
      renameEl.focus();
      renameEl.select();
    }
  });
  const renameErr = $derived(datasets.rename ? nameError(datasets.rename.text.trim(), datasets.list, datasets.rename.id) : '');

  function renameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void datasets.commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.rename = null;
    }
  }
  function winDown(e: PointerEvent) {
    if (dp.menu && !(e.target as Element | null)?.closest?.('[data-ds-menu]')) dp.menu = null;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (dp.ask) dp.cancelDuplicate();
    else if (dp.menu) dp.menu = null;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  const memText = (d: DsRecord) => {
    const b = dp.memory(d);
    return b == null ? '—' : sizeText(b);
  };
</script>

<svelte:window onpointerdown={winDown} onkeydowncapture={winKey} />

{#snippet genomeTags(d: DsRecord)}
  {@const g = dp.genomes(d)}
  {#if g.tags.length}
    <span class="tag" class:guess={g.guess} title={tagTip(tagNames(g.tags)) || undefined}>{tagText(tagNames(g.tags))}</span>
  {/if}
{/snippet}

{#snippet location(d: DsRecord)}
  {#if dp.location(d) === 'server'}
    <span class="loc" title={T.inKernel} aria-label={T.inKernel} data-loc="server"><Icon name="server" size={14} /></span>
  {:else}
    <span class="loc" title={T.inBrowser} aria-label={T.inBrowser} data-loc="browser"><Icon name="laptop" size={14} /></span>
  {/if}
{/snippet}

{#snippet menuList(items: DsMenuItem[], d: DsRecord, label: string)}
  <div class="menu" role="menu" aria-label={label}>
    {#each items as a, i (i)}
      {#if a === 'sep'}
        <span role="separator" class="msep"></span>
      {:else}
        <button type="button" role="menuitem" class:danger={a.danger} disabled={!!a.dis} title={a.dis || undefined} onclick={(e) => (e.stopPropagation(), dp.act(d, a.label))}
          >{a.label}</button
        >
      {/if}
    {/each}
  </div>
{/snippet}

{#if dsInfo.page && datasets.current}
  <DatasetInfoPage />
{:else}
<div class="root" data-datasets-page>
  <header class="head">
    <div class="bar" class:bulkbar={nChecked > 0}>
    {#if nChecked}
      <div class="bulk" role="toolbar" aria-label={T.selected(nChecked)} data-ds-bulk>
        <span class="count">{T.selected(nChecked)}</span>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!!bb.merge} title={bb.merge || undefined} onclick={() => dp.bulkMerge()}>{T.merge}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!!bb.unload} title={bb.unload || undefined} onclick={() => dp.bulkUnload()}>{T.actUnload}</button>
        <button type="button" class="btn btn-sm danger" data-sc="btn-secondary" disabled={!!bb.remove} title={bb.remove || undefined} onclick={() => dp.bulkRemove()}>{T.actRemove}</button>
        <button type="button" class="link clear" data-sc="link" onclick={() => dp.clearSelection()}>{T.clearSelection}</button>
      </div>
    {:else}
      <h1>{T.title}</h1>
      <div class="mem" class:warn data-ds-memory>
        <span class="figure">{r ? usageText(used, limit) : '—'}</span>
        <span class="track" role="meter" aria-label={mp.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span class="fill" style="width:{pct}%"></span>
        </span>
        <button type="button" class="link" data-sc="link" data-ds-memory-settings onclick={() => dp.openMemory()}>{T.memorySettings}</button>
        {#if list.length}<button type="button" class="btn btn-sm" data-sc="btn-secondary" data-ds-open-more aria-disabled={!!datasets.block} title={datasets.block || undefined} onclick={() => !datasets.block && dp.openLoader()}>{T.openBtn}</button>{/if}
      </div>
    {/if}
    </div>
    {#if dp.ask}
      <div class="ask" role="alertdialog" aria-label={dp.ask.line} data-ds-ask>
        <span>{dp.ask.line}</span>
        <span class="ask-acts">
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => dp.cancelDuplicate()}>{T.cancel}</button>
          <button type="button" class="btn btn-sm" data-sc="btn-primary" bind:this={askBtn} onclick={() => void dp.confirmDuplicate()}>{T.actDuplicate}</button>
        </span>
      </div>
    {/if}
  </header>

  {#if !list.length}
    <div class="scroll none">
      <div class="empty" role="status" data-ds-empty>
        <span>{T.empty}</span>
        <button type="button" class="btn" data-sc="btn-primary" onclick={() => dp.openLoader()}>{T.openBtn}</button>
      </div>
      <!-- a Jupyter kernel reads no browser copy -->
      {#if !datasets.noStore}<BrowserCopies />{/if}
    </div>
  {:else}
    <div class="body">
      <div class="scroll">
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col" class="c-check">
                <label class="chk">
                  <input
                    type="checkbox"
                    name="datasets-page-check-all"
                    checked={dp.allChecked}
                    indeterminate={nChecked > 0 && !dp.allChecked}
                    aria-label={T.selectAll}
                    onchange={() => dp.toggleAll()}
                  />
                </label>
              </th>
              <th scope="col" class="c-name">{T.colName}</th>
              <th scope="col" class="num">{T.colShape}</th>
              <th scope="col" class="num">{T.colMemory}</th>
              <th scope="col">{T.colGenome}</th>
              <th scope="col" class="num">{T.colSteps}</th>
              <th scope="col" class="num"><span use:glossaryHover={glossaryEntry('restore point')}>{T.colRestore}</span></th>
              <th scope="col">{T.colSaved}</th>
              <th scope="col">{T.colLocation}</th>
              <th scope="col" class="c-more"><span class="sr">{T.rowMenu('')}</span></th>
            </tr>
          </thead>
          <tbody>
            {#each list as d (d.id)}
              {@const cur = dp.isCurrent(d)}
              {@const saved = dp.saved(d)}
              {@const shape = datasets.shapeOf(d)}
              <tr class:on={dp.sel === d.id} aria-selected={dp.sel === d.id} data-ds-row={d.id} onclick={(e) => !(e.target as Element).closest('.c-check') && dp.select(d.id)}>
                <td class="c-check">
                  <label class="chk">
                    <input
                      type="checkbox"
                      name="datasets-page-check"
                      checked={dp.checked.includes(d.id)}
                      aria-label={T.select(d.name)}
                      onchange={() => dp.toggleCheck(d.id)}
                    />
                  </label>
                </td>
                <td class="c-name">
                  <span class="name">{d.name}</span>
                  {#if cur}<span class="open-tag" data-ds-open>{T.open}</span>{/if}
                </td>
                <td class="num">{shape ? `${fmtInt(shape[0])} × ${fmtInt(shape[1])}` : '—'}</td>
                <td class="num" title={dp.memory(d) == null ? T.notInMemory : undefined}>{memText(d)}</td>
                <td>{@render genomeTags(d)}</td>
                <td class="num">{dp.steps(d)}</td>
                <td class="num">{dp.restorePoints(d)}</td>
                <td>
                  {#if backingTag(datasets.stateOf(d))}<span class="tag gone" data-ds-gone>{backingTag(datasets.stateOf(d))}</span>
                  {:else}<span class:amber={saved.warn} data-ds-saved>{saved.text}</span>{/if}
                </td>
                <td>{@render location(d)}</td>
                <td class="c-more" data-ds-menu>
                  <button
                    type="button"
                    class="more"
                    data-sc="btn-icon"
                    aria-haspopup="menu"
                    aria-expanded={dp.menu === d.id}
                    aria-label={T.rowMenu(d.name)}
                    title={T.rowMenu(d.name)}
                    onclick={(e) => (e.stopPropagation(), dp.toggleMenu(d.id))}
                  >
                    <Icon name="ellipsis" size={14} />
                  </button>
                  {#if dp.menu === d.id}{@render menuList(dp.menuItems(d), d, T.rowMenu(d.name))}{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if !datasets.noStore}<BrowserCopies />{/if}
      </div>

      {#if nChecked}
        {@const sum = dp.bulkSummary}
        <aside class="details" aria-label={T.selected(nChecked)} data-ds-details data-ds-summary>
          <div class="sumline" data-ds-summary-line>{sum.line}</div>
          <ul class="names" data-ds-summary-names>
            {#each sum.names as n, i (i)}<li>{n}</li>{/each}
          </ul>
        </aside>
      {:else if sel}
        {@const fp = dp.fingerprint(sel)}
        {@const src = dp.sourceName(sel)}
        {@const opened = dp.opened(sel)}
        {@const recent = dp.recent(sel)}
        {@const g = dp.genomes(sel)}
        {@const di = dp.infoOf(sel)}
        {@const da = dp.details(sel)}
        {@const st = dp.status(sel)}
        <aside class="details" aria-label={sel.name} data-ds-details>
          <div class="hdr">
            {#if datasets.rename?.id === sel.id}
              <input
                bind:this={renameEl}
                class="rn"
                data-sc="field"
                name="dataset-page-rename"
                aria-label={T.actRename}
                spellcheck="false"
                aria-invalid={!!renameErr}
                bind:value={datasets.rename.text}
                onkeydown={renameKey}
                onblur={() => void datasets.commitRename()}
              />
              {#if renameErr}<span class="err" role="alert">{renameErr}</span>{/if}
            {:else}
              <div class="nameline">
                <h2 class="dname">{sel.name}</h2>
                <button type="button" class="icon-btn" data-sc="btn-icon" data-ds-rename aria-label={T.actRename} title={T.actRename} onclick={() => dp.rename(sel.id)}><Icon name="pen" size={14} /></button>
                {#if dp.isCurrent(sel)}<span class="open-tag">{T.open}</span>{/if}
              </div>
            {/if}
            <div class="status" data-ds-status>{#each st as p, i (i)}{#if i}{' · '}{/if}<span class:amber={p.warn}>{p.text}</span>{/each}</div>
          </div>
          <div class="bar-acts" data-ds-actions>
            {#if da.primary}
              {@const p = da.primary}
              <button type="button" class="btn" data-sc="btn-primary" data-ds-primary disabled={!!p.dis} title={p.dis || undefined} onclick={() => dp.act(sel, p.label)}>{p.label}</button>
            {/if}
            {#each da.secondary as a (a.label)}
              <button type="button" class="btn" data-sc="btn-secondary" disabled={!!a.dis} title={a.dis || undefined} onclick={() => dp.act(sel, a.label)}>{a.label}</button>
            {/each}
            <span class="pmenu" data-ds-menu>
              <button
                type="button"
                class="btn more-md"
                data-sc="btn-secondary"
                data-ds-panel-more
                aria-haspopup="menu"
                aria-expanded={dp.menu === `panel:${sel.id}`}
                aria-label={T.rowMenu(sel.name)}
                title={T.rowMenu(sel.name)}
                onclick={(e) => (e.stopPropagation(), dp.toggleMenu(`panel:${sel.id}`))}
              >
                <Icon name="ellipsis" size={16} />
              </button>
              {#if dp.menu === `panel:${sel.id}`}{@render menuList(da.menu, sel, T.rowMenu(sel.name))}{/if}
            </span>
          </div>
          <section class="ds-sec" data-ds-info>
            <div class="sh"><span class="lbl">{IT.section}</span><button type="button" class="link" data-sc="link" data-ds-info-edit onclick={() => void dp.editInfo(sel.id)}>{IT.edit}</button></div>
            {#if di?.title}<span class="ititle" data-ds-info-title>{di.title}</span>{:else}<span class="mut">{T.noTitle}</span>{/if}
            <span class="chips">
              {#if dp.isCurrent(sel)}<InfoChip />{:else if di}<span class="chip-static" data-ds-info-chip>{countText(di.done, di.total)}</span>{/if}
            </span>
          </section>
          <section class="ds-sec">
            <div class="sh"><span class="lbl">{T.colGenome}</span><button type="button" class="link" data-sc="link" data-ds-genomes onclick={() => dp.editGenomes(sel.id)}>{T.editGenome}</button></div>
            <span class="chips">
              {#each g.tags as t (t)}<span class="tag" class:guess={g.guess}>{tagName(t)}</span>{/each}
            </span>
          </section>
          {#if src || fp || opened}
            <section class="ds-sec">
              <div class="sh"><span class="lbl">{T.source}</span></div>
              {#if src}<span class="mono src" data-ds-source>{src}</span>{/if}
              {#if fp}<span class="mono mut fp" use:glossaryHover={glossaryEntry('fingerprint')} data-ds-fingerprint>{T.fingerprint(fp)}</span>{/if}
              {#if opened}<span class="mut meta">{opened}</span>{/if}
            </section>
          {/if}
          <section class="ds-sec">
            <div class="sh"><span class="lbl">{T.recentSteps}</span><button type="button" class="link" data-sc="link" data-ds-open-history onclick={() => void dp.openHistory(sel.id)}>{T.openHistory}</button></div>
            {#if recent.length}
              <ol class="hist" data-ds-recent>
                {#each recent as e, i (i)}<li><span class="step">{dp.label(e)}</span>{#if dp.stepAgo(e)}<span class="mut when">{dp.stepAgo(e)}</span>{/if}</li>{/each}
              </ol>
            {:else}
              <span class="mut">{T.noHistory}</span>
            {/if}
          </section>
        </aside>
      {/if}
    </div>
  {/if}
</div>

{/if}

{#if dp.orgDialog}<GenomesDialog d={dp.orgDialog} />{/if}

<style>
  .root {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    font-size: var(--sc-fs-md);
    font-variant-numeric: tabular-nums;
  }
  .head {
    border-bottom: 1px solid var(--sc-line-soft);
  }
  /* the bar is 44 px in both modes (nothing shifts when bulk mode starts); bulk mode tints it */
  .bar {
    box-sizing: border-box;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: 0 var(--sc-s-5);
    overflow: hidden;
  }
  .bar.bulkbar {
    background: var(--sc-accent-soft);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .mem {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
  .figure {
    color: var(--sc-ink);
  }
  .track {
    display: block;
    width: 160px;
    height: 6px;
    border-radius: 3px;
    background: var(--sc-run-track);
    overflow: hidden;
  }
  .track .fill {
    display: block;
    height: 100%;
    background: var(--sc-ok);
  }
  .warn .fill {
    background: var(--sc-warn);
  }
  .warn .figure {
    color: var(--sc-warn-ink);
  }
  .link {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .link:hover:not(:disabled) {
    color: var(--sc-link-hover);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .ask {
    margin: 0 var(--sc-s-5) var(--sc-s-3);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
  }
  .ask-acts {
    display: flex;
    gap: var(--sc-s-2);
  }
  .tag.gone {
    border-color: var(--sc-warn-line);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .scroll.none {
    display: flex;
    flex-direction: column;
  }
  .empty {
    flex: 1 0 auto;
    padding: var(--sc-s-5) 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-3);
    color: var(--sc-muted);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .scroll {
    flex: 1 1 auto;
    min-width: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--sc-fs-md);
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 36px;
    padding: 0 var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line);
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    text-align: left;
    white-space: nowrap;
  }
  td {
    height: 36px;
    padding: 0 var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .num {
    text-align: right;
  }
  tbody tr {
    cursor: pointer;
  }
  tbody tr:hover:not(.on) {
    background: var(--sc-surface-2);
  }
  tbody tr.on {
    background: var(--sc-row-selected);
  }
  tbody tr.on td:first-child {
    box-shadow: inset 2px 0 0 var(--sc-accent);
  }
  .c-name {
    min-width: 180px;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .open-tag {
    display: inline-block;
    margin-left: var(--sc-s-2);
    padding: 0 6px;
    border-radius: 3px;
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 18px;
  }
  .tag {
    display: inline-block;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 6px;
    border: 1px solid var(--sc-line);
    border-radius: 3px;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    vertical-align: middle;
  }
  .tag.guess {
    border-style: dashed;
  }
  .amber {
    color: var(--sc-warn-ink);
  }
  .loc {
    display: inline-flex;
    color: var(--sc-ink-2);
  }
  .c-more {
    position: relative;
    width: 36px;
    padding: 0 var(--sc-s-1);
  }
  /* quiet icon button, 28 px hit area: shown on row hover, keyboard focus within the row, the selected row, and always
     on a device without hover */
  .more {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-ink-2);
    opacity: 0;
  }
  tbody tr:hover .more,
  tbody tr:focus-within .more,
  tbody tr.on .more,
  .more[aria-expanded='true'] {
    opacity: 1;
  }
  @media (hover: none) {
    .more {
      opacity: 1;
    }
  }
  .menu {
    position: absolute;
    top: calc(100% - 4px);
    right: 0;
    z-index: 30;
    min-width: 200px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-regular);
  }
  .pmenu .menu {
    top: calc(100% + 2px);
  }
  .menu button {
    height: 32px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu button:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .menu button:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .menu button.danger:not(:disabled),
  .bulk .danger:not(:disabled) {
    color: var(--sc-danger-ink);
  }
  .msep {
    display: block;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .bulk {
    flex: 1 1 auto;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-md);
  }
  .count {
    margin-right: var(--sc-s-2);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-semibold);
  }
  .clear {
    margin-left: auto;
  }
  .c-check {
    width: 32px;
    padding: 0 0 0 var(--sc-s-2);
  }
  .chk {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    cursor: pointer;
  }
  .chk input {
    width: 16px;
    height: 16px;
    margin: 0;
    cursor: pointer;
  }
  .link:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .details {
    flex: 0 0 360px;
    width: 360px;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-4);
    border-left: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
  }
  .hdr {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding-bottom: var(--sc-s-3);
  }
  .nameline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .nameline .open-tag {
    margin-left: var(--sc-s-1);
  }
  .dname {
    margin: 0;
    min-width: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .icon-btn {
    width: 28px;
    height: 28px;
    color: var(--sc-ink-2);
  }
  .status {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .status .amber {
    color: var(--sc-warn-ink);
  }
  .rn {
    width: 100%;
  }
  .err {
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-sm);
  }
  .bar-acts {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--sc-s-2);
    padding-bottom: var(--sc-s-3);
  }
  .pmenu {
    position: relative;
    margin-left: auto;
  }
  .more-md {
    width: var(--sc-h-md);
    padding: 0;
  }
  .ds-sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) 0;
    border-top: 1px solid var(--sc-line-soft);
    overflow-wrap: anywhere;
  }
  .sh {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .lbl {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
  }
  .src {
    color: var(--sc-ink);
    font-size: 13px;
  }
  .fp {
    font-size: var(--sc-fs-sm);
  }
  .mut {
    color: var(--sc-muted);
  }
  .meta {
    font-size: var(--sc-fs-sm);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .chips:empty {
    display: none;
  }
  .ititle {
    color: var(--sc-ink);
  }
  .chip-static {
    padding: 2px 8px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    font-size: var(--sc-fs-sm);
  }
  .hist {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .hist li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-3);
  }
  .hist .when {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
  }
  .sumline {
    padding-bottom: var(--sc-s-3);
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .names {
    margin: 0;
    padding: var(--sc-s-3) 0 0;
    border-top: 1px solid var(--sc-line-soft);
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    overflow-wrap: anywhere;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
