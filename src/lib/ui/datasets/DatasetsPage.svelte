<!-- The Datasets page (docs/contracts/datasets-files-pages.md §1): the memory line on top ("2.1 of 4.0 GB", Memory
     settings), a table of the datasets held (Name with "Open" on the current one, Cells × genes, Memory, Genome, Steps,
     Restore points, Saved, Location), a row's ⋯ menu, and the selected row's details on the right (320 px): source file
     and fingerprint, opened, genomes (Genomes…), the last 3 History entries with Open History, the actions (primary
     Open or Load, then Save…, Export…, Duplicate, Start over…, and the quiet Unload and Remove; docs/contracts/
     dataset-switcher.md §2). A checkbox column: with rows checked the bulk bar ("2 selected", Merge datasets…, Unload,
     Remove, Clear selection) replaces the memory line. Duplicate asks first over 80 % of the memory limit. No dataset: "No datasets open" with Open…. The details panel's "Dataset
     info" (title, the checklist chip, "Edit…") opens the Info sub-page (docs/contracts/dataset-info.md; DatasetInfoPage)
     in the page's place. State: state/datasetsPage.svelte.ts; the actions are the switcher's
     (state/datasets.svelte.ts). -->
<script lang="ts">
  import { MEM_REFRESH_MS, nearLimit, sizeText, usageShare, usageText } from '../../memory';
  import { fmtInt } from '../../state/clock.svelte';
  import { tagText, tagTip, ORG_TEXT } from '../../organisms';
  import { tagName, tagNames } from '../../state/genomes.svelte';
  import { DS_TEXT as T } from '../../pages';
  import { datasets, nameError, type DsRecord } from '../../state/datasets.svelte';
  import { datasetsPage as dp } from '../../state/datasetsPage.svelte';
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

{#if dsInfo.page && datasets.current}
  <DatasetInfoPage />
{:else}
<div class="root" data-datasets-page>
  <header class="head">
    <h1>{T.title}</h1>
    {#if nChecked}
      <div class="bulk" role="toolbar" aria-label={T.selected(nChecked)} data-ds-bulk>
        <span class="count">{T.selected(nChecked)}</span>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={!!bb.merge} title={bb.merge || undefined} onclick={() => dp.bulkMerge()}>{T.merge}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={!!bb.unload} title={bb.unload || undefined} onclick={() => dp.bulkUnload()}>{T.actUnload}</button>
        <button type="button" class="btn btn-sm danger" data-sc="btn-ghost" disabled={!!bb.remove} title={bb.remove || undefined} onclick={() => dp.bulkRemove()}>{T.actRemove}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => dp.clearSelection()}>{T.clearSelection}</button>
      </div>
    {:else}
      <div class="mem" class:warn data-ds-memory>
        <span class="figure">{r ? usageText(used, limit) : '—'}</span>
        <span class="track" role="meter" aria-label={mp.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span class="bar" style="width:{pct}%"></span>
        </span>
        <button type="button" class="link" data-sc="link" data-ds-memory-settings onclick={() => dp.openMemory()}>{T.memorySettings}</button>
        {#if list.length}<button type="button" class="btn btn-sm" data-sc="btn-secondary" data-ds-open-more aria-disabled={!!datasets.block} title={datasets.block || undefined} onclick={() => !datasets.block && dp.openLoader()}>{T.openBtn}</button>{/if}
      </div>
    {/if}
  </header>

  {#if dp.ask}
    <div class="ask" role="alertdialog" aria-label={dp.ask.line} data-ds-ask>
      <span>{dp.ask.line}</span>
      <span class="ask-acts">
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => dp.cancelDuplicate()}>{T.cancel}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-primary" bind:this={askBtn} onclick={() => void dp.confirmDuplicate()}>{T.actDuplicate}</button>
      </span>
    </div>
  {/if}

  {#if !list.length}
    <div class="empty" role="status" data-ds-empty>
      <span>{T.empty}</span>
      <button type="button" class="btn" data-sc="btn-primary" onclick={() => dp.openLoader()}>{T.openBtn}</button>
    </div>
  {:else}
    <div class="body">
      <div class="scroll">
        <table class="tbl">
          <thead>
            <tr>
              <th scope="col" class="c-check">
                <input
                  type="checkbox"
                  name="datasets-page-check-all"
                  checked={dp.allChecked}
                  indeterminate={nChecked > 0 && !dp.allChecked}
                  aria-label={T.selectAll}
                  onchange={() => dp.toggleAll()}
                />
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
              <tr class:on={dp.sel === d.id} aria-selected={dp.sel === d.id} data-ds-row={d.id} onclick={() => dp.select(d.id)}>
                <td class="c-check">
                  <input
                    type="checkbox"
                    name="datasets-page-check"
                    checked={dp.checked.includes(d.id)}
                    aria-label={T.select(d.name)}
                    onclick={(e) => e.stopPropagation()}
                    onchange={() => dp.toggleCheck(d.id)}
                  />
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
                <td><span class:amber={saved.warn} data-ds-saved>{saved.text}</span></td>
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
                  {#if dp.menu === d.id}
                    <div class="menu" role="menu" aria-label={T.rowMenu(d.name)}>
                      {#each dp.menuItems(d) as a, i (i)}
                        {#if a === 'sep'}
                          <span role="separator" class="msep"></span>
                        {:else}
                          <button type="button" role="menuitem" class:danger={a.danger} disabled={!!a.dis} title={a.dis || undefined} onclick={(e) => (e.stopPropagation(), dp.act(d, a.label))}
                            >{a.label}</button
                          >
                        {/if}
                      {/each}
                    </div>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if sel}
        {@const fp = dp.fingerprint(sel)}
        {@const src = dp.sourceName(sel)}
        {@const recent = dp.recent(sel)}
        {@const g = dp.genomes(sel)}
        {@const di = dp.infoOf(sel)}
        {@const da = dp.details(sel)}
        <aside class="details" aria-label={sel.name} data-ds-details>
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
            <h2 class="dname">{sel.name}</h2>
          {/if}
          <dl>
            {#if src}<dd class="mono src" data-ds-source>{src}</dd>{/if}
            {#if fp}<dd class="mono mut" use:glossaryHover={glossaryEntry('fingerprint')} data-ds-fingerprint>{T.fingerprint(fp)}</dd>{/if}
            {#if dp.opened(sel)}<dd class="mut">{dp.opened(sel)}</dd>{/if}
          </dl>
          <div class="field">
            <span class="lbl">{T.colGenome}</span>
            <span class="chips">
              {#each g.tags as t (t)}<span class="tag" class:guess={g.guess}>{tagName(t)}</span>{/each}
              <button type="button" class="link" data-sc="link" data-ds-genomes onclick={() => dp.editGenomes(sel.id)}>{ORG_TEXT.menuItem}</button>
            </span>
          </div>
          <div class="field" data-ds-info>
            <span class="lbl">{IT.section}</span>
            {#if di?.title}<span class="ititle" data-ds-info-title>{di.title}</span>{/if}
            <span class="chips">
              {#if dp.isCurrent(sel)}<InfoChip />{:else if di}<span class="chip-static" data-ds-info-chip>{countText(di.done, di.total)}</span>{/if}
              <button type="button" class="link" data-sc="link" data-ds-info-edit onclick={() => void dp.editInfo(sel.id)}>{IT.edit}</button>
            </span>
          </div>
          <div class="field">
            <span class="lbl">{T.colSteps}</span>
            {#if recent.length}
              <ol class="hist" data-ds-recent>
                {#each recent as e, i (i)}<li>{dp.label(e)}</li>{/each}
              </ol>
            {:else}
              <span class="mut">{T.noHistory}</span>
            {/if}
            <button type="button" class="link" data-sc="link" data-ds-open-history onclick={() => void dp.openHistory(sel.id)}>{T.openHistory}</button>
          </div>
          <div class="acts" data-ds-actions>
            {#if da.primary}
              {@const p = da.primary}
              <button type="button" class="btn btn-sm" data-sc="btn-primary" data-ds-primary disabled={!!p.dis} title={p.dis || undefined} onclick={() => !p.dis && p.run()}>{p.label}</button>
            {/if}
            {#each da.secondary as a (a.label)}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!!a.dis} title={a.dis || undefined} onclick={() => dp.act(sel, a.label)}>{a.label}</button>
            {/each}
          </div>
          <div class="quiet" data-ds-quiet>
            {#each da.quiet as a (a.label)}
              <button type="button" class="link" class:danger={a.danger} data-sc="link" disabled={!!a.dis} title={a.dis || undefined} onclick={() => dp.act(sel, a.label)}>{a.label}</button>
            {/each}
          </div>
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
    font-variant-numeric: tabular-nums;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4) var(--sc-s-5) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg, 16px);
    font-weight: var(--sc-fw-semibold, 600);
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
  .bar {
    display: block;
    height: 100%;
    background: var(--sc-ok);
  }
  .warn .bar {
    background: var(--sc-warn);
  }
  .warn .figure {
    color: var(--sc-warn-ink);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .ask {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    margin: var(--sc-s-3) var(--sc-s-5) 0;
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-bg, var(--sc-surface-2));
    font-size: var(--sc-fs-sm);
  }
  .ask-acts {
    display: flex;
    gap: var(--sc-s-2);
  }
  .empty {
    flex: 1 1 auto;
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
    font-size: var(--sc-fs-sm);
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: 6px var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line);
    background: var(--sc-surface);
    color: var(--sc-muted);
    font-weight: var(--sc-fw-medium);
    text-align: left;
    white-space: nowrap;
  }
  td {
    padding: 6px var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
    white-space: nowrap;
  }
  .num {
    text-align: right;
  }
  tbody tr {
    cursor: pointer;
  }
  tbody tr:hover {
    background: var(--sc-hover, var(--sc-surface-2));
  }
  tbody tr.on {
    background: var(--sc-accent-bg, var(--sc-surface-2));
  }
  .c-name {
    min-width: 180px;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .open-tag {
    margin-left: var(--sc-s-2);
    padding: 0 6px;
    border-radius: 3px;
    background: var(--sc-accent);
    color: var(--sc-on-accent, #fff);
    font-size: 11px;
  }
  .tag {
    display: inline-block;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 4px;
    border: 1px solid var(--sc-line-soft);
    border-radius: 3px;
    color: var(--sc-muted);
    font-size: 11px;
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
    color: var(--sc-muted);
  }
  .c-more {
    position: relative;
    width: 32px;
  }
  .more {
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .menu {
    position: absolute;
    top: calc(100% - 4px);
    right: 0;
    z-index: 30;
    min-width: 160px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    padding: 6px var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .menu button:hover:not(:disabled) {
    background: var(--sc-hover, var(--sc-surface-2));
  }
  .menu button:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .menu button.danger:not(:disabled),
  .link.danger:not(:disabled),
  .bulk .danger:not(:disabled) {
    color: var(--sc-danger-ink, var(--sc-danger));
  }
  .msep {
    display: block;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .bulk {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 32px;
    font-size: var(--sc-fs-sm);
  }
  .count {
    font-weight: var(--sc-fw-medium);
    margin-right: var(--sc-s-2);
  }
  .c-check {
    width: 28px;
    padding-right: 0;
  }
  .quiet {
    margin-top: auto;
    display: flex;
    gap: var(--sc-s-4);
    padding-top: var(--sc-s-2);
  }
  .link:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .details {
    flex: 0 0 320px;
    width: 320px;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-left: 1px solid var(--sc-line-soft);
    background: var(--sc-surface-2);
    font-size: var(--sc-fs-sm);
  }
  .dname {
    margin: 0;
    font-size: var(--sc-fs-md, 14px);
    font-weight: var(--sc-fw-semibold, 600);
    overflow-wrap: anywhere;
  }
  .rn {
    width: 100%;
  }
  .err {
    color: var(--sc-danger);
    font-size: 12px;
  }
  dl {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .mut {
    color: var(--sc-muted);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .lbl {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .ititle {
    overflow-wrap: anywhere;
  }
  .chip-static {
    padding: 2px 8px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    font-size: 12px;
  }
  .hist {
    margin: 0;
    padding-left: 18px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
