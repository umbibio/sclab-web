<!-- The Files page (docs/contracts/datasets-files-pages.md §2): a toolbar (Filter files, Group by, the filter chips
     Genome · Kind · Location · Used by, the column menu, Add files: with a server, To this browser / To server), or with
     rows checked the bulk bar ("3 selected", Set genome…, Copy to server, Copy to this browser, Download, Delete, Clear
     selection); a table with a sticky header, sortable columns, collapsible group rows with counts and virtualized rows
     (only the rows in view are drawn); the details panel on the right (320 px) for one file, or "3 files" for several.
     Files dropped anywhere on the page are added (with a server: asked where). Empty: "No files yet · drop them here or
     use Add files"; none passing the filters: "No files match · Clear filters". State: state/filesPage.svelte.ts. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { storagePlace } from '../../state/storagePlace.svelte';
  import { fmtSize } from '../../nb';
  import { PANEL_TEXT as P, shortSha } from '../../files';
  import { tagText, tagTip, ORG_TEXT } from '../../organisms';
  import { genomeStore, tagName, tagNames } from '../../state/genomes.svelte';
  import {
    CHIPS,
    chipOptions,
    chipValueText,
    EXTRA_COLS,
    EXTRA_LABEL,
    fmtModified,
    FP_TEXT as T,
    KIND_NAMES,
    PAGE_GROUP_BYS,
    splitName,
    usedBySummary,
    windowRows,
    type ChipKey,
    type ExtraCol,
    type PageItem,
    type PageKind,
    type PageRow,
    type SortKey,
  } from '../../pages';
  import { filesPage as pg, ROW_H } from '../../state/filesPage.svelte';
  import { filesPanel as fp } from '../../state/filesPanel.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { ui } from '../../state/ui.svelte';
  import { folderOf } from '../../filesView';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import { GENE_TABLE_TEXT as GT } from '../../state/geneTable.svelte';
  import { glossaryEntry } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';
  import GenomesDialog from './GenomesDialog.svelte';

  const KIND_ICON: Record<PageKind, IconName> = {
    dataset: 'database',
    mtx: 'layout-grid',
    annotation: 'file-text',
    table: 'table',
    gene_table: 'table-properties',
    gene_set: 'dna',
    markers: 'list-checks',
    model: 'brain-circuit',
    workflow: 'workflow',
    other: 'file',
  };

  // leaving the page: a delete waiting for its Undo toast runs now (and the toast closes)
  onDestroy(() => void pg.flushDeletes());

  // the page shows, the backend changes: both sides and the server's notes again
  $effect(() => {
    void runtime.backend;
    void runtime.status;
    void pg.refresh();
  });

  const server = $derived(!!fp.server);
  const items = $derived(pg.items);
  const rows = $derived(pg.rows);
  const win = $derived(windowRows(rows.length, ROW_H, pg.scrollTop, pg.viewH));
  const shown = $derived(rows.slice(win.start, win.end));
  const bulk = $derived(pg.checked.length > 0);
  const panel = $derived(pg.panel);
  const cols = $derived(pg.cols);
  // checkbox · Name · Kind · Genome · Size · Location · Used by · Modified · the extra columns
  const grid = $derived(`32px minmax(200px, 2fr) 150px 120px 80px 72px minmax(120px, 1fr) 110px${cols.map(() => ' 140px').join('')}`);

  let input = $state<HTMLInputElement>();
  let addTo = $state<'browser' | 'server'>('browser');
  let over = $state(false);
  let nameEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (nameEl) {
      nameEl.focus();
      nameEl.select();
    }
  });
  let delBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => delBtn?.focus());

  // Show in Files: the row scrolled into view (the table is virtualized: by its place in the rows)
  let gridEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const t = pg.scrollTo;
    if (!t || !gridEl) return;
    const i = pg.rows.findIndex((r) => r.type === 'file' && r.p.it.key === t.key);
    if (i < 0) return;
    const top = i * ROW_H;
    const el = gridEl;
    queueMicrotask(() => {
      if (top < el.scrollTop || top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - el.clientHeight / 3);
    });
  });

  function choose(to: 'browser' | 'server') {
    addTo = to;
    pg.menu = null;
    input?.click();
  }
  function picked(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const list = [...(el.files ?? [])];
    el.value = '';
    pg.add(list, addTo);
  }
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  function dragOver(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    over = true;
  }
  function drop(e: DragEvent) {
    over = false;
    const list = [...(e.dataTransfer?.files ?? [])];
    if (!list.length) return;
    e.preventDefault();
    pg.drop(list);
  }
  function winDown(e: PointerEvent) {
    if (pg.menu && !(e.target as Element | null)?.closest?.('[data-fp-menu]')) pg.menu = null;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (pg.delAsk) pg.cancelDelete();
    else if (pg.dropAsk) pg.cancelDrop();
    else if (pg.menu) pg.menu = null;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function nameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void pg.commitName();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      pg.cancelName();
    }
  }
  const sortMark = (k: SortKey) => (pg.sort.key === k ? (pg.sort.desc ? 'descending' : 'ascending') : 'none');
  const extraText = (p: PageItem, c: ExtraCol): string => {
    if (c === 'organism') return p.organisms.join(', ');
    if (c === 'madeFrom') return p.madeFrom;
    if (c === 'license') return p.license;
    if (c === 'fingerprint') return p.it.sha256 ? shortSha(p.it.sha256) : '';
    return p.notes;
  };
  const locSize = (p: PageItem, l: 'browser' | 'server'): number | null => (l === 'browser' ? (p.it.browser?.size ?? null) : (p.it.server?.size ?? null));
  /** "Made from": the source file, when it is here */
  const sourceKey = (p: PageItem): string | null => {
    const sha = p.it.browser?.meta?.source?.sha256;
    return sha && items.some((q) => q.it.key === `sha:${sha}`) ? `sha:${sha}` : null;
  };
  function openHistory() {
    ui.secTab = 'history';
    ui.goto('data');
  }
</script>

<svelte:window onpointerdown={winDown} onkeydowncapture={winKey} />

{#snippet sortHead(k: SortKey, label: string, cls = '')}
  <span class="th {cls}" role="columnheader" aria-sort={sortMark(k)}>
    <button type="button" class="sort" onclick={() => pg.sortBy(k)} data-sort={k}>
      {label}
      {#if pg.sort.key === k}<Icon name={pg.sort.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}
    </button>
  </span>
{/snippet}

{#snippet locIcons(p: PageItem)}
  <span class="where">
    {#if p.it.locations.includes('browser')}<span class="loc" title={T.onBrowser} data-loc="browser"><Icon name="laptop" size={13} /></span>{/if}
    {#if p.it.locations.includes('server')}<span class="loc" title={T.onServer} data-loc="server"><Icon name="server" size={13} /></span>{/if}
  </span>
{/snippet}

{#snippet chip(k: ChipKey)}
  {@const v = pg.filters[k]}
  <span class="ctl" data-fp-menu>
    {#if v}
      <span class="chip on" data-chip={k}>
        <button type="button" class="chip-btn" aria-haspopup="menu" aria-expanded={pg.menu === k} onclick={() => pg.openMenu(k)}>{T.chipOn(k, chipValueText(k, v, genomeStore.reg))}</button>
        <button type="button" class="chip-x" aria-label={T.clearChip(k)} title={T.clearChip(k)} onclick={() => pg.setChip(k, null)}>×</button>
      </span>
    {:else}
      <button type="button" class="chip" aria-haspopup="menu" aria-expanded={pg.menu === k} data-chip={k} onclick={() => pg.openMenu(k)}>
        {T.chip[k]}<Icon name="chevron-down" size={12} />
      </button>
    {/if}
    {#if pg.menu === k}
      <div class="menu" role="menu" aria-label={T.chip[k]}>
        <div class="mscroll">
          <button type="button" role="menuitemradio" aria-checked={!v} onclick={() => pg.setChip(k, null)}>{T.any}</button>
          {#each chipOptions(items, k, genomeStore.reg) as o (o)}
            <button type="button" role="menuitemradio" aria-checked={v === o} onclick={() => pg.setChip(k, o)}>{chipValueText(k, o, genomeStore.reg)}</button>
          {/each}
        </div>
      </div>
    {/if}
  </span>
{/snippet}

{#snippet fileRow(r: Extract<PageRow, { type: 'file' }>)}
  {@const p = r.p}
  {@const [a, b] = splitName(p.it.name)}
  {@const on = pg.isChecked(p.it.key)}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    tabindex="-1"
    class="tr file"
    class:on={on || (!bulk && pg.focus === p.it.key)}
    role="row"
    aria-selected={on}
    style="grid-template-columns:{grid}"
    data-fp-row={p.it.key}
    onclick={() => pg.open(p.it.key)}
  >
    <span class="td c-check" role="gridcell">
      <input type="checkbox" name="files-page-check" checked={on} aria-label={T.select(p.it.name)} onclick={(e) => e.stopPropagation()} onchange={() => pg.toggleCheck(p.it.key)} />
    </span>
    <span class="td c-name" role="gridcell" title={p.it.name}>
      <span class="kicon"><Icon name={KIND_ICON[p.kind]} size={14} /></span>
      <span class="na">{a}</span><span class="nb">{b}</span>
    </span>
    <span class="td mut" role="gridcell">{KIND_NAMES[p.kind]}</span>
    <span class="td" role="gridcell">
      {#if p.it.tags.length}<span class="tag" class:guess={!!p.it.guess} title={tagTip(tagNames(p.it.tags), p.it.guess) || undefined}>{tagText(tagNames(p.it.tags))}</span>{/if}
    </span>
    <span class="td num sc-num" role="gridcell">{p.it.size != null ? fmtSize(p.it.size) : ''}</span>
    <span class="td" role="gridcell">{@render locIcons(p)}</span>
    <span class="td mut" role="gridcell">{usedBySummary(p.it.used)}</span>
    <span class="td mut sc-num" role="gridcell">{fmtModified(p.modified)}</span>
    {#each cols as c (c)}<span class="td mut" role="gridcell" title={extraText(p, c) || undefined}>{extraText(p, c)}</span>{/each}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="root" class:over data-files-page ondragover={dragOver} ondragleave={() => (over = false)} ondrop={drop}>
  <header class="head">
    <h1>{T.title}{#if storagePlace.filesHead}<span class="where" data-fp-where>{storagePlace.filesHead}</span>{/if}</h1>
    {#if bulk}
      <div class="bar bulk" role="toolbar" aria-label={T.selected(pg.checked.length)} data-fp-bulk>
        <span class="count sc-num">{T.selected(pg.checked.length)}</span>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.setGenomeAll()}>{T.setGenome}</button>
        {#if server}<button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={!pg.canCopyToServer} onclick={() => pg.copyToServer()}>{T.copyToServer}</button>{/if}
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={!pg.canCopyToBrowser} onclick={() => pg.copyToBrowser()}>{T.copyToBrowser}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => void pg.download()}>{T.download}</button>
        <button type="button" class="btn btn-sm danger" data-sc="btn-ghost" onclick={() => pg.askDelete()}>{T.delete}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.clearSelection()}>{T.clearSelection}</button>
      </div>
    {:else}
      <div class="bar" role="toolbar" aria-label={T.title} data-fp-toolbar>
        <input class="filter" data-sc="field" type="search" name="files-page-filter" placeholder={T.filter} aria-label={T.filter} value={pg.filters.text} oninput={(e) => pg.setText(e.currentTarget.value)} />
        <label class="gb">
          <span class="mut">{T.groupBy}</span>
          <select data-sc="field" name="files-page-group" value={pg.groupBy} onchange={(e) => pg.setGroupBy(e.currentTarget.value as typeof pg.groupBy)}>
            {#each PAGE_GROUP_BYS as g (g)}<option value={g}>{T.groupLabels[g]}</option>{/each}
          </select>
        </label>
        {#each CHIPS as k (k)}{@render chip(k)}{/each}
        <span class="grow"></span>
        <span class="ctl" data-fp-menu>
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" aria-haspopup="menu" aria-expanded={pg.menu === 'cols'} onclick={() => pg.openMenu('cols')} data-fp-cols>
            {T.columns}<Icon name="chevron-down" size={12} />
          </button>
          {#if pg.menu === 'cols'}
            <div class="menu" role="menu" aria-label={T.columns}>
              {#each EXTRA_COLS as c (c)}
                <button type="button" role="menuitemcheckbox" aria-checked={cols.includes(c)} onclick={() => pg.toggleCol(c)}>
                  <span class="box" aria-hidden="true">{#if cols.includes(c)}<Icon name="check" size={12} />{/if}</span>{EXTRA_LABEL[c]}
                </button>
              {/each}
            </div>
          {/if}
        </span>
        <span class="ctl" data-fp-menu>
          <button type="button" class="btn btn-sm" data-sc="btn-primary" aria-haspopup={server ? 'menu' : undefined} aria-expanded={server ? pg.menu === 'add' : undefined} data-fp-add onclick={() => (server ? pg.openMenu('add') : choose('browser'))}>
            <Icon name="plus" size={14} />{T.add}
          </button>
          {#if pg.menu === 'add' && server}
            <div class="menu" role="menu" aria-label={T.add} data-fp-add-menu>
              <button type="button" role="menuitem" onclick={() => choose('browser')}>{T.toBrowser}</button>
              <button type="button" role="menuitem" onclick={() => choose('server')}>{T.toServer}</button>
            </div>
          {/if}
        </span>
      </div>
    {/if}
    <input name="files-page-add" bind:this={input} type="file" multiple hidden onchange={picked} />
    {#each fp.transfers as t (t.id)}
      <div class="xfer" class:bad={t.status === 'error'} data-transfer={t.to}>
        <div class="xline">
          <span class="xtxt" role={t.status === 'error' ? 'alert' : 'status'}>{fp.line(t)}</span>
          {#if t.status === 'error'}
            <button type="button" class="link" data-sc="link" onclick={() => fp.retry(t)}>{P.retry}</button>
            <button type="button" class="xbtn" data-sc="btn-icon" aria-label={P.dismiss} title={P.dismiss} onclick={() => fp.dismiss(t)}><Icon name="x" size={12} /></button>
          {:else}
            <button type="button" class="xbtn" data-sc="btn-icon" aria-label={P.cancelCopy(t.name)} title={P.cancelCopy(t.name)} onclick={() => fp.cancel(t)}><Icon name="x" size={12} /></button>
          {/if}
        </div>
        {#if t.status === 'running'}
          <span class="pbar" aria-hidden="true"><span class="fill" class:sweep={!t.total} style={t.total ? `width:${Math.min(100, (100 * t.done) / t.total)}%` : undefined}></span></span>
        {/if}
      </div>
    {/each}
  </header>

  {#if pg.empty}
    <div class="empty" role="status" data-fp-empty>{T.empty}</div>
  {:else}
    <div class="body">
      <div class="scroll" bind:this={gridEl} role="grid" aria-label={T.title} aria-rowcount={rows.length} bind:clientHeight={pg.viewH} onscroll={(e) => (pg.scrollTop = e.currentTarget.scrollTop)}>
        <div class="tr thead" role="row" style="grid-template-columns:{grid}">
          <span class="th c-check" role="columnheader">
            <input type="checkbox" name="files-page-check-all" checked={pg.allChecked} aria-label={T.selectAll} onchange={() => pg.toggleAll()} />
          </span>
          {@render sortHead('name', T.colName)}
          {@render sortHead('kind', T.colKind)}
          {@render sortHead('genome', T.colGenome)}
          {@render sortHead('size', T.colSize, 'num')}
          {@render sortHead('location', T.colLocation)}
          {@render sortHead('used', T.colUsedBy)}
          {@render sortHead('modified', T.colModified)}
          {#each cols as c (c)}{@render sortHead(c, EXTRA_LABEL[c])}{/each}
        </div>
        {#if pg.noMatch}
          <div class="nomatch" role="status" data-fp-nomatch>
            {T.noMatch} · <button type="button" class="link" data-sc="link" onclick={() => pg.clearFilters()}>{T.clearFilters}</button>
          </div>
        {:else}
          <div style="height:{win.padTop}px" aria-hidden="true"></div>
          {#each shown as r (r.id)}
            {#if r.type === 'group'}
              <div class="tr group" role="row" data-fp-group={r.group}>
                <button type="button" class="gbtn" aria-expanded={!r.collapsed} aria-label={r.collapsed ? T.expand(r.label) : T.collapse(r.label)} onclick={() => pg.toggleGroup(r.group)}>
                  <Icon name={r.collapsed ? 'chevron-right' : 'chevron-down'} size={14} />
                  <span class="glabel">{r.label}</span>
                  <span class="gcount sc-num">{r.count}</span>
                </button>
              </div>
            {:else}
              {@render fileRow(r)}
            {/if}
          {/each}
          <div style="height:{win.padBottom}px" aria-hidden="true"></div>
        {/if}
      </div>

      {#if panel && 'one' in panel}
        {@const p = panel.one}
        {@const meta = p.it.browser?.meta}
        {@const use = pg.useStep(p)}
        {@const src = sourceKey(p)}
        <aside class="details" aria-label={p.it.name} data-fp-details>
          {#if pg.naming?.key === p.it.key}
            <input bind:this={nameEl} class="rn mono" data-sc="field" name="files-page-rename" aria-label={T.rename} spellcheck="false" aria-invalid={!!pg.naming.error} bind:value={pg.naming.text} oninput={() => pg.naming && (pg.naming.error = '')} onkeydown={nameKey} onblur={() => void pg.commitName()} />
            {#if pg.naming.error}<span class="err" role="alert">{pg.naming.error}</span>{/if}
          {:else}
            <button type="button" class="dname mono" title={T.rename} data-fp-name onclick={() => pg.startName(p)}>{p.it.name}</button>
          {/if}
          <div class="pfield"><span class="lbl">{T.kind}</span><span>{KIND_NAMES[p.kind]}</span></div>
          <div class="pfield">
            <span class="lbl">{T.genome}</span>
            <span class="chips">
              {#each p.it.tags as t (t)}<span class="tag" class:guess={!!p.it.guess}>{tagName(t)}</span>{/each}
              <button type="button" class="link" data-sc="link" data-fp-genomes onclick={() => pg.editGenomes(p)}>{ORG_TEXT.menuItem}</button>
            </span>
          </div>
          {#if p.organisms.length}<div class="pfield"><span class="lbl">{T.organism}</span><span>{p.organisms.join(', ')}</span></div>{/if}
          <label class="pfield">
            <span class="lbl">{T.notes}</span>
            {#key p.it.key}
              <textarea data-sc="field" name="files-page-notes" rows="3" placeholder={T.notesPlaceholder} value={p.notes} onblur={(e) => void pg.setNotes(p, e.currentTarget.value)}></textarea>
            {/key}
          </label>
          {#if p.madeFrom}
            <div class="pfield" data-fp-made-from>
              {#if src}
                <button type="button" class="link" data-sc="link" onclick={() => pg.open(src)}>{T.madeFrom(p.madeFrom)}</button>
              {:else}
                <span>{T.madeFrom(p.madeFrom)}</span>
              {/if}
            </div>
          {/if}
          {#if meta?.source}<div class="pfield"><span class="mut" data-fp-source-opts>{GT.sourceOpts(meta.source)}</span></div>{/if}
          {#if meta?.hosted}<div class="pfield" data-fp-hosted><span class="lbl">{GT.hostedFrom}</span><span>{GT.hostedName(meta.hosted)}</span></div>{/if}
          {#if p.license}<div class="pfield"><span>{T.license(p.license)}</span></div>{/if}
          {#if meta?.hosted?.citation}<div class="pfield"><span class="lbl">{T.citation}</span><span class="mut">{meta.hosted.citation}</span></div>{/if}
          {#if p.it.sha256}<div class="pfield"><span class="mono mut" use:glossaryHover={glossaryEntry('fingerprint')} data-fp-fingerprint>{T.fingerprint(p.it.sha256)}</span></div>{/if}
          <div class="pfield">
            <span class="lbl">{T.locations}</span>
            {#each p.it.locations as l (l)}
              {@const n = locSize(p, l)}
              <span class="locrow" data-fp-loc={l}>
                <Icon name={l === 'server' ? 'server' : 'laptop'} size={13} />{l === 'server' ? T.server : T.browser}{#if n != null}<span class="mut sc-num"> · {fmtSize(n)}</span>{/if}
              </span>
            {/each}
          </div>
          <div class="pfield">
            <span class="lbl">{T.usedBy}</span>
            {#if p.it.used.length}
              <ul class="used" data-fp-used>
                {#each [...p.it.used].reverse() as u, i (i)}
                  <li><button type="button" class="link" data-sc="link" onclick={openHistory}>{u.label}</button><span class="mut"> · {u.dataset}</span></li>
                {/each}
              </ul>
            {:else}
              <span class="mut">{T.notUsedYet}</span>
            {/if}
          </div>
          {#if p.it.server && !p.it.server.store && pg.folders.length > 1}
            <label class="pfield">
              <span class="lbl">{T.folder}</span>
              <select data-sc="field" name="files-page-folder" data-fp-folder value={folderOf(p.it.server.path)} onchange={(e) => void pg.moveTo(p, e.currentTarget.value)}>
                {#each pg.folders as f (f.path)}<option value={f.path}>{f.label}</option>{/each}
              </select>
            </label>
          {/if}
          <div class="acts" data-fp-actions>
            <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => void pg.download([p])}>{T.download}</button>
            {#if pg.canMakeTable(p)}<button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.makeTable(p)}>{T.makeTable}</button>{/if}
            {#if use}
              {@const why = pg.useBlock(p)}
              <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={!!why} title={why || undefined} onclick={() => void pg.useIn(p)}>{use.label}</button>
            {/if}
            <button type="button" class="btn btn-sm danger" data-sc="btn-ghost" onclick={() => pg.askDelete([p])}>{T.delete}</button>
          </div>
        </aside>
      {:else if panel && 'many' in panel}
        {@const total = panel.many.reduce((s, p) => s + (p.it.size ?? 0), 0)}
        <aside class="details" aria-label={T.nFiles(panel.many.length)} data-fp-details-many>
          <h2 class="dname">{T.nFiles(panel.many.length)}</h2>
          <div class="pfield">
            <span class="lbl">{T.genome}</span>
            <span class="chips">
              {#each panel.many[0].it.tags.filter((t) => panel.many.every((p) => p.it.tags.includes(t))) as t (t)}<span class="tag">{tagName(t)}</span>{/each}
              <button type="button" class="link" data-sc="link" data-fp-genomes-all onclick={() => pg.setGenomeAll(panel.many)}>{ORG_TEXT.menuItem}</button>
            </span>
          </div>
          <div class="pfield"><span class="lbl">{T.colSize}</span><span class="sc-num" data-fp-total>{T.totalSize(total)}</span></div>
        </aside>
      {/if}
    </div>
  {/if}
</div>

{#if pg.delAsk}
  <div class="scrim">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-label={pg.delAsk.line} data-fp-delete>
      <p>{pg.delAsk.line}</p>
      <div class="dacts">
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.cancelDelete()}>{ORG_TEXT.cancel}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-danger" bind:this={delBtn} onclick={() => void pg.confirmDelete()}>{T.delete}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.dropAsk}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-label={T.dropAsk(pg.dropAsk.length)} data-fp-drop-ask>
      <p>{T.dropAsk(pg.dropAsk.length)}</p>
      <div class="dacts">
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.cancelDrop()}>{ORG_TEXT.cancel}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => pg.dropTo('server')}>{T.toServer}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-primary" onclick={() => pg.dropTo('browser')}>{T.toBrowser}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.orgDialog}<GenomesDialog d={pg.orgDialog} />{/if}

<style>
  .xfer {
    padding: 4px 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-2);
    font-size: 12px;
  }
  .xline {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .xtxt {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .xfer.bad .xtxt {
    color: var(--sc-danger);
    white-space: normal;
  }
  .xbtn {
    width: 22px;
    height: 22px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .xfer .pbar {
    display: block;
    height: 2px;
    margin-top: 3px;
    background: var(--sc-line-soft);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--sc-accent);
  }
  .fill.sweep {
    width: 30%;
    animation: sweep 1.2s linear infinite;
  }
  @keyframes sweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(340%);
    }
  }
  .root {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
  }
  .root.over {
    outline: 2px dashed var(--sc-accent);
    outline-offset: -4px;
  }
  .head {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-4) var(--sc-s-5) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .where {
    margin-left: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg, 16px);
    font-weight: var(--sc-fw-semibold, 600);
  }
  .bar {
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
  .filter {
    width: 220px;
  }
  .gb {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .grow {
    flex: 1 1 auto;
  }
  .ctl {
    position: relative;
    display: inline-flex;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--sc-line);
    border-radius: 13px;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    cursor: pointer;
  }
  .chip.on {
    padding: 0 0 0 8px;
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
  }
  .chip-btn,
  .chip-x {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .chip-x {
    width: 22px;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 30;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .grow ~ .ctl .menu {
    left: auto;
    right: 0;
  }
  .mscroll {
    max-height: 320px;
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
  }
  .menu button {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 6px var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--sc-surface-2);
  }
  .menu [aria-checked='true'] {
    font-weight: var(--sc-fw-medium);
  }
  .box {
    width: 14px;
    display: inline-flex;
  }
  .empty {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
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
    font-size: var(--sc-fs-sm);
  }
  .tr {
    display: grid;
    align-items: center;
    min-width: max-content;
    height: 36px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .thead {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--sc-surface);
    border-bottom-color: var(--sc-line);
  }
  .th,
  .td {
    min-width: 0;
    padding: 0 var(--sc-s-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .num {
    text-align: right;
  }
  .sort {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .file {
    cursor: pointer;
  }
  .file:hover {
    background: var(--sc-surface-2);
  }
  .file.on {
    background: var(--sc-row-selected);
    box-shadow: inset 2px 0 0 var(--sc-accent);
  }
  .c-check {
    display: flex;
    justify-content: center;
  }
  .c-name {
    display: flex;
    align-items: center;
  }
  .kicon {
    flex: 0 0 auto;
    display: inline-flex;
    margin-right: 6px;
    color: var(--sc-muted);
  }
  .na {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nb {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .group {
    display: flex;
    background: var(--sc-surface-2);
  }
  .gbtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 100%;
    padding: 0 var(--sc-s-2);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .gcount {
    color: var(--sc-muted);
    font-weight: normal;
  }
  .nomatch {
    padding: var(--sc-s-5);
    text-align: center;
    color: var(--sc-muted);
  }
  .tag {
    display: inline-block;
    max-width: 110px;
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
  .where {
    display: inline-flex;
    gap: 4px;
    color: var(--sc-muted);
  }
  .loc {
    display: inline-flex;
  }
  .mut {
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .danger {
    color: var(--sc-danger);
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
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font-size: var(--sc-fs-md, 14px);
    font-weight: var(--sc-fw-semibold, 600);
    text-align: left;
    overflow-wrap: anywhere;
    cursor: text;
  }
  .rn {
    width: 100%;
  }
  .err {
    color: var(--sc-danger);
    font-size: 12px;
  }
  .pfield {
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
  textarea {
    width: 100%;
    resize: vertical;
    font: inherit;
  }
  .locrow {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .used {
    margin: 0;
    padding-left: 16px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgb(0 0 0 / 0.3));
  }
  .dlg {
    min-width: 320px;
    max-width: 480px;
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-3, var(--sc-shadow-2));
  }
  .dlg p {
    margin: 0 0 var(--sc-s-3);
  }
  .dacts {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
</style>
