<!-- The left panel's Files section (designer's specs 2026-12-17: Files in the left panel, genome tags, grouping).
     Header: "Files" and its count; on the right the genome button ("All genomes", "GRCh38", "GRCh38, GRCm39": a menu of
     checkboxes, genomes under organism sub-headers, then "Show all"), the View button (sliders, "Group and filter": Group by, Show, Reset view; a dot
     when the view isn't the default) and "+" ("Add files"; with a server its menu "Add to this browser" / "Add to
     server"). Under it, while a row is dragged, the drop targets that make sense ("Copy to this browser", "Copy to
     server"); the copies under way ("Uploading markers.csv · 340 of 1,200 MB", a thin bar, ×; a failure "Can't copy …"
     with Retry); "Filtered · 5 hidden · Reset" when the Show filters hide files. Then the groups (default: what the
     file is for), each collapsible with a muted count and, at its end, the genome filter's "3 hidden" / "Hide 3".
     A row: kind icon (its kind in the tooltip), the name middle-truncated, genome tags (about 10 characters each, "+1" past two; a suggestion
     dashed: click confirms), with a server the location icons (laptop, server), the size; its tooltip "Used by …" and "Last used in
     …"; a click opens its details, ⋯ its menu. Files dropped from the desktop land in this browser. State:
     filesPanel (state/filesPanel.svelte.ts), the model filesView.ts. -->
<script lang="ts">
  import { fmtAdded, FILES_TEXT as T, KIND_LABEL, PANEL_TEXT as P, sha8, type FileKind } from '../../files';
  import { lastUsedText, rowTip, usedByText, VIEW_TEXT as V, GROUP_BYS, type FileItem, type ViewRow, type ViewGroup } from '../../filesView';
  import { activeLabel, menuGroups, ORG_TEXT, tagText, tagTip } from '../../organisms';
  import { fmtSize } from '../../state/clock.svelte';
  import { filesPanel as fp } from '../../state/filesPanel.svelte';
  import { GENE_TABLE_TEXT as GT } from '../../state/geneTable.svelte';
  import { leftPanel } from '../../state/leftPanel.svelte';
  import { genomeOrgs, orgFilter } from '../../state/organism.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { ui } from '../../state/ui.svelte';
  import { NAV_TEXT } from '../../pages';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import PanelSection from './PanelSection.svelte';
  import GenomesDialog from './GenomesDialog.svelte';

  const KIND_ICON: Record<FileKind, IconName> = {
    table: 'table',
    gene_sets: 'dna',
    markers: 'list-checks',
    reference: 'database',
    model: 'brain-circuit',
    gene_table: 'table-properties',
    other: 'file',
  };

  // the section shows, the backend changes: both sides again
  $effect(() => {
    void runtime.backend;
    void runtime.status;
    void fp.refresh();
  });

  const view = $derived(fp.view);
  const server = $derived(!!fp.server);
  const store = $derived(fp.browser);
  let input = $state<HTMLInputElement>();
  let addTo = $state<'browser' | 'server'>('browser');
  let orgMenu = $state(false);
  let deskOver = $state(false);
  let confirmBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => confirmBtn?.focus());
  let renameEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (renameEl) {
      renameEl.focus();
      renameEl.select();
    }
  });

  // Show in Files, a copy done: the row scrolled into view
  $effect(() => {
    const k = fp.highlight;
    if (!k || typeof document === 'undefined') return;
    queueMicrotask(() => document.querySelector(`[data-file-key="${CSS.escape(k)}"]`)?.scrollIntoView?.({ block: 'nearest' }));
  });

  /** "markers_long_name.csv" → ["markers_long_na", "me.csv"]: the end (with the extension) never truncates */
  function split(name: string): [string, string] {
    const ext = /(\.(csv|tsv|txt)\.gz|\.[^.]{1,8})$/i.exec(name)?.[0] ?? '';
    const keep = Math.min(name.length, ext.length + 4);
    return [name.slice(0, name.length - keep), name.slice(name.length - keep)];
  }

  function pick(e: Event & { currentTarget: HTMLInputElement }) {
    const list = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    fp.add(list, addTo);
  }
  function choose(to: 'browser' | 'server') {
    addTo = to;
    fp.addMenu = false;
    input?.click();
  }

  function winDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if (!t?.closest?.('[data-files-menu]')) {
      orgMenu = false;
      fp.viewMenu = false;
      fp.addMenu = false;
      if (fp.menu && !t?.closest?.('.more-wrap')) fp.menu = null;
      if (fp.details && !t?.closest?.('.row-wrap')) fp.details = null;
    }
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (store.confirm) {
      e.preventDefault();
      e.stopPropagation();
      store.confirm = null;
      return;
    }
    if (orgMenu || fp.viewMenu || fp.addMenu || fp.menu || fp.details) {
      orgMenu = false;
      fp.viewMenu = false;
      fp.addMenu = false;
      fp.menu = null;
      fp.details = null;
    }
  }
  function renameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void fp.commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      fp.cancelRename();
    }
  }

  function deskDrag(e: DragEvent) {
    if (fp.drag || !e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    deskOver = true;
  }
  function deskDrop(e: DragEvent) {
    if (fp.drag) return;
    const list = [...(e.dataTransfer?.files ?? [])];
    deskOver = false;
    if (!list.length) return;
    e.preventDefault();
    void fp.dropFiles(list);
  }
  const iconOf = (it: FileItem): IconName => KIND_ICON[it.kind] ?? 'file';
  const isRenaming = (g: ViewGroup, r: ViewRow) => !!r.item && fp.renaming?.row === `${g.id}|${r.item.key}`;
</script>

<svelte:window onpointerdown={winDown} onkeydowncapture={winKey} />

{#snippet actions()}
  <span class="ctl" data-files-menu>
    <button type="button" class="orgbtn" aria-haspopup="menu" aria-expanded={orgMenu} aria-label="{ORG_TEXT.filterLabel} · {activeLabel(orgFilter.active)}" title={activeLabel(orgFilter.active)} onclick={() => (orgMenu = !orgMenu)}>
      <span class="orgtxt">{activeLabel(orgFilter.active)}</span>
      <Icon name="chevron-down" size={12} />
    </button>
    {#if orgMenu}
      <div class="menu" role="menu" aria-label={ORG_TEXT.filterLabel} data-org-menu>
        <div class="mscroll">
          {#each menuGroups(fp.tagsInUse, genomeOrgs.map) as grp (grp.organism)}
            <span class="mhead" role="presentation">{grp.organism}</span>
            {#each grp.genomes as o (o)}
              <button type="button" role="menuitemcheckbox" aria-checked={orgFilter.active.includes(o)} onclick={() => orgFilter.toggle(o)}>
                <span class="box" aria-hidden="true">{#if orgFilter.active.includes(o)}<Icon name="check" size={12} />{/if}</span>{o}
              </button>
            {/each}
          {/each}
        </div>
        <span class="sep" role="separator"></span>
        <button type="button" role="menuitem" onclick={() => ((orgFilter.showAll(), (orgMenu = false)))}>{ORG_TEXT.showAll}</button>
      </div>
    {/if}
  </span>
  <span class="ctl" data-files-menu>
    <button type="button" class="icon" data-sc="btn-icon" aria-haspopup="menu" aria-expanded={fp.viewMenu} aria-label={V.button} title={V.button} data-view-button onclick={() => (fp.viewMenu = !fp.viewMenu)}>
      <Icon name="sliders-horizontal" size={14} />
      {#if fp.changed}<span class="dot" data-view-dot aria-hidden="true"></span>{/if}
    </button>
    {#if fp.viewMenu}
      <div class="menu" role="menu" aria-label={V.button} data-view-menu>
        <span class="mhead" role="presentation">{V.groupBy}</span>
        {#each GROUP_BYS as g (g)}
          <button type="button" role="menuitemradio" aria-checked={fp.groupBy === g} onclick={() => fp.setGroupBy(g)}>
            <span class="box" aria-hidden="true">{#if fp.groupBy === g}<Icon name="check" size={12} />{/if}</span>{V.groupLabels[g]}
          </button>
        {/each}
        <span class="sep" role="separator"></span>
        <span class="mhead" role="presentation">{V.show}</span>
        <button type="button" role="menuitemcheckbox" aria-checked={fp.show.browser} onclick={() => fp.toggleShow('browser')}>
          <span class="box" aria-hidden="true">{#if fp.show.browser}<Icon name="check" size={12} />{/if}</span>{V.showBrowser}
        </button>
        {#if server}
          <button type="button" role="menuitemcheckbox" aria-checked={fp.show.server} onclick={() => fp.toggleShow('server')}>
            <span class="box" aria-hidden="true">{#if fp.show.server}<Icon name="check" size={12} />{/if}</span>{V.showServer}
          </button>
        {/if}
        <button type="button" role="menuitemcheckbox" aria-checked={fp.show.usedHere} onclick={() => fp.toggleShow('usedHere')}>
          <span class="box" aria-hidden="true">{#if fp.show.usedHere}<Icon name="check" size={12} />{/if}</span>{V.showUsedHere}
        </button>
        <span class="sep" role="separator"></span>
        <button type="button" role="menuitem" onclick={() => fp.resetView()}>{V.reset}</button>
      </div>
    {/if}
  </span>
  <span class="ctl" data-files-menu>
    <button type="button" class="icon" data-sc="btn-icon" aria-label={P.add} title={P.add} aria-haspopup={server ? 'menu' : undefined} aria-expanded={server ? fp.addMenu : undefined} data-files-add onclick={() => (server ? (fp.addMenu = !fp.addMenu) : choose('browser'))}>
      <Icon name="plus" size={14} />
    </button>
    {#if fp.addMenu && server}
      <div class="menu" role="menu" aria-label={P.add} data-add-menu>
        <button type="button" role="menuitem" onclick={() => choose('browser')}>{V.addTo('browser')}</button>
        <button type="button" role="menuitem" onclick={() => choose('server')}>{V.addTo('server')}</button>
      </div>
    {/if}
  </span>
{/snippet}

{#snippet tags(it: FileItem)}
  {#if it.tags.length}
    {#if it.guess}
      <button type="button" class="tag guess" title={tagTip(it.tags, it.guess)} aria-label={ORG_TEXT.confirm(tagText(it.tags))} data-tag-guess onclick={(e) => (e.stopPropagation(), fp.confirmGuess(it))}>{tagText(it.tags)}</button>
    {:else}
      <span class="tag" title={tagTip(it.tags) || undefined}>{tagText(it.tags)}</span>
    {/if}
  {/if}
{/snippet}

{#snippet fileRow(g: ViewGroup, r: ViewRow, it: FileItem)}
  {@const [a, b] = split(it.name)}
  <div class="row-wrap" data-file-key={it.key}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="row"
      class:dim={r.hidden}
      class:flash={fp.highlight === it.key}
      class:twin={fp.hoverKey === it.key}
      class:sel={fp.details === r.id}
      style="padding-left:{8 + r.depth * 14}px"
      draggable="true"
      title={rowTip(it) || undefined}
      data-row-id={r.id}
      ondragstart={(e) => {
        fp.startDrag(it, r.id);
        e.dataTransfer?.setData('text/plain', it.name);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
      }}
      ondragend={() => fp.endDrag()}
      onpointerenter={() => (fp.hoverKey = it.key)}
      onpointerleave={() => fp.hoverKey === it.key && (fp.hoverKey = null)}
    >
      <span class="kind" title={KIND_LABEL[it.kind]}><Icon name={iconOf(it)} size={14} /></span>
      {#if isRenaming(g, r) && fp.renaming}
        <input
          bind:this={renameEl}
          class="rn mono"
          data-sc="field"
          name="files-panel-rename"
          aria-label={P.rename}
          spellcheck="false"
          aria-invalid={!!fp.renaming.error}
          bind:value={fp.renaming.text}
          oninput={() => fp.renaming && (fp.renaming.error = '')}
          onkeydown={renameKey}
          onblur={() => void fp.commitRename()}
        />
      {:else}
        <button type="button" class="name" onclick={() => fp.toggleDetails(r.id)} aria-expanded={fp.details === r.id}>
          <span class="na">{a}</span><span class="nb">{b}</span>
        </button>
      {/if}
      {@render tags(it)}
      <span class="where">
        {#if server}
          {#if it.locations.includes('browser')}<span class="loc" title={V.onBrowser} data-loc="browser"><Icon name="laptop" size={12} /></span>{/if}
          {#if it.locations.includes('server')}<span class="loc" title={V.onServer} data-loc="server"><Icon name="server" size={12} /></span>{/if}
        {/if}
        <span class="size">{it.size != null ? fmtSize(it.size) : ''}</span>
      </span>
      <span class="more-wrap">
        <button type="button" class="more" data-sc="btn-icon" aria-haspopup="menu" aria-expanded={fp.menu === r.id} aria-label="{P.rowMenu} · {it.name}" onclick={() => fp.openMenu(r.id)}>
          <Icon name="ellipsis" size={14} />
        </button>
        {#if fp.menu === r.id}
          <div class="menu rowmenu" role="menu" aria-label="{P.rowMenu} · {it.name}">
            {#each fp.actions(it, g.id) as m (m.label)}
              <button type="button" role="menuitem" class:danger={m.danger} onclick={() => fp.act(it, m.label, g.id)}>{m.label}</button>
            {/each}
          </div>
        {/if}
      </span>
    </div>
    {#if isRenaming(g, r) && fp.renaming?.error}<span class="err" role="alert">{fp.renaming.error}</span>{/if}
    {#if fp.details === r.id}
      {@const meta = it.browser?.meta}
      <div class="details" role="dialog" aria-label={it.name} data-file-details>
        <div class="dname mono">{it.name}</div>
        <dl>
          <dt>{T.colKind}</dt><dd>{KIND_LABEL[it.kind]}</dd>
          {#if it.size != null}<dt>{T.colSize}</dt><dd>{fmtSize(it.size)}</dd>{/if}
          {#if it.browser}<dt>{T.colAdded}</dt><dd>{fmtAdded(it.browser.added)}</dd>{/if}
          {#if it.server}<dt>{P.path}</dt><dd class="mono">{it.server.path}</dd>{/if}
          {#if it.tags.length}<dt>{ORG_TEXT.groupByGenome}</dt><dd>{it.tags.join(', ')}{it.guess ? ` · ${ORG_TEXT.suggested.toLowerCase()}` : ''}</dd>{/if}
          {#if meta?.source}
            <dt>{GT.madeFrom}</dt>
            <dd data-file-source>
              <span class="mono">{meta.source.name}</span>{#if meta.source.sha256}<span class="mut mono fp8" title={T.historyShaTip(meta.source.sha256)}>{sha8(meta.source.sha256)}</span>{/if}
              <span class="sub">{GT.sourceOpts(meta.source)}</span>
            </dd>
          {/if}
          {#if meta?.hosted}<dt>{GT.hostedFrom}</dt><dd data-file-hosted>{GT.hostedName(meta.hosted)}</dd>{/if}
        </dl>
        {#if meta?.hosted?.license}<p class="mut" data-file-license>{T.license(meta.hosted.license)}</p>{/if}
        {#if meta?.hosted?.citation}<p class="mut cite" data-file-citation>{meta.hosted.citation}</p>{/if}
        {#if usedByText(it)}<p class="mut">{usedByText(it)}</p>{/if}
        {#if lastUsedText(it)}<p class="mut">{lastUsedText(it)}</p>{/if}
        {#if it.sha256}<p class="mut mono" title={T.historyShaTip(it.sha256)}>{T.shaTip(it.sha256)}</p>{/if}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet folderRow(r: ViewRow)}
  {@const f = r.folder!}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="row folder"
    class:over={fp.over === `dir:${f.path}`}
    style="padding-left:{8 + r.depth * 14}px"
    data-folder={f.path}
    ondragover={(e) => {
      if (fp.canMoveInto(f.path)) {
        e.preventDefault();
        fp.over = `dir:${f.path}`;
      }
    }}
    ondragleave={() => fp.over === `dir:${f.path}` && (fp.over = null)}
    ondrop={(e) => {
      e.preventDefault();
      void fp.drop({ folder: f.path });
    }}
  >
    <button type="button" class="name fold" aria-expanded={r.open} aria-label={r.open ? P.collapse(f.name) : P.expand(f.name)} onclick={() => fp.toggleFolder(f.path)}>
      <Icon name={r.open ? 'chevron-down' : 'chevron-right'} size={12} />
      <span class="kind" title={P.folder}><Icon name={r.open ? 'folder-open' : 'folder'} size={14} /></span>
      <span class="na">{f.name}</span>
    </button>
  </div>
{/snippet}

<PanelSection
  id="files"
  title={P.files}
  count={fp.items.length}
  collapsed={leftPanel.collapsed.files}
  ontoggle={() => leftPanel.toggle('files')}
  {actions}
  grow
  expand={{ label: NAV_TEXT.openFiles, run: () => ui.goto('files') }}
>
  <input bind:this={input} type="file" name="files-panel-add" multiple hidden onchange={pick} />
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="files" class:deskover={deskOver} ondragover={deskDrag} ondragleave={() => (deskOver = false)} ondrop={deskDrop} data-files-body>
    {#if fp.drag && fp.dropTargets.length}
      <div class="targets" data-drop-targets>
        {#each fp.dropTargets as to (to)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="target"
            class:over={fp.over === `copy:${to}`}
            data-drop-target={to}
            ondragover={(e) => {
              e.preventDefault();
              fp.over = `copy:${to}`;
            }}
            ondragleave={() => fp.over === `copy:${to}` && (fp.over = null)}
            ondrop={(e) => {
              e.preventDefault();
              void fp.drop({ copy: to });
            }}
          >
            <Icon name={to === 'server' ? 'server' : 'laptop'} size={14} />{P.copyTo(to)}
          </div>
        {/each}
      </div>
    {/if}
    {#each fp.transfers as t (t.id)}
      <div class="xfer" class:bad={t.status === 'error'} data-transfer={t.to}>
        <div class="xline">
          <span class="xtxt" role={t.status === 'error' ? 'alert' : 'status'}>{fp.line(t)}</span>
          {#if t.status === 'error'}
            <button type="button" class="link" data-sc="link" onclick={() => fp.retry(t)}>{P.retry}</button>
            <button type="button" class="icon" data-sc="btn-icon" aria-label={P.dismiss} title={P.dismiss} onclick={() => fp.dismiss(t)}><Icon name="x" size={12} /></button>
          {:else}
            <button type="button" class="icon" data-sc="btn-icon" aria-label={P.cancelCopy(t.name)} title={P.cancelCopy(t.name)} onclick={() => fp.cancel(t)}><Icon name="x" size={12} /></button>
          {/if}
        </div>
        {#if t.status === 'running'}
          <span class="bar" aria-hidden="true"><span class="fill" class:sweep={!t.total} style={t.total ? `width:${Math.min(100, (100 * t.done) / t.total)}%` : undefined}></span></span>
        {/if}
      </div>
    {/each}
    {#if view.filtered}
      <p class="filtered" data-filtered>{V.filtered(view.filtered)} · <button type="button" class="link" data-sc="link" onclick={() => fp.resetView()}>{V.resetLink}</button></p>
    {/if}
    {#if store.error}<p class="err" role="alert">{store.error}</p>{/if}
    {#if fp.empty}
      <p class="empty" role="status" data-files-empty>{P.emptyBrowser}</p>
    {/if}
    {#each view.groups as g (g.id)}
      {@const shut = !view.flat && fp.isCollapsed(g.id)}
      <div class="group" data-group={g.id}>
        {#if !view.flat}
          <button type="button" class="ghead" aria-expanded={!shut} onclick={() => fp.toggleGroup(g.id)}>
            <Icon name={shut ? 'chevron-right' : 'chevron-down'} size={12} />
            <span class="glabel">{g.label}</span>
            <span class="gcount">{g.count}</span>
            {#if g.location === 'browser'}<span class="gmeta">{fmtSize(fp.browserBytes)}</span>{/if}
            {#if g.location === 'server'}<span class="gmeta mono">{fp.serverRoot}</span>{/if}
          </button>
        {/if}
        {#if !shut}
          {#each g.rows as r (r.id)}
            {#if r.item}{@render fileRow(g, r, r.item)}{:else if r.folder}{@render folderRow(r)}{/if}
          {/each}
          {#if g.location === 'server' && !g.rows.length && !g.hiddenCount}
            <p class="empty" role="status">{P.emptyServer(fp.serverRoot)}</p>
          {/if}
          {#if g.hiddenCount}
            <button type="button" class="hid link" data-sc="link" data-hidden-link onclick={() => fp.toggleHidden(g.id)}>{g.showHidden ? P.hide(g.hiddenCount) : P.hidden(g.hiddenCount)}</button>
          {/if}
        {/if}
      </div>
    {/each}
    {#if server && fp.srvStatus === 'error'}<p class="err" role="alert">{fp.srvError}</p>{/if}
    <button type="button" class="all link" data-sc="link" data-all-files onclick={() => ui.goto('files')}>{NAV_TEXT.allFiles}</button>
  </div>
</PanelSection>

{#if store.confirm}
  {@const c = store.confirm}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-filedel-title" tabindex="-1">
      <div class="dhead">
        <h2 id="sc-filedel-title">{T.confirmTitle(c.name)}</h2>
        <button type="button" data-sc="btn-icon" class="icon" aria-label="Close" title="Close" onclick={() => (store.confirm = null)}><Icon name="x" size={16} /></button>
      </div>
      <p class="dbody">{T.confirmLine(c.used_by.length)}</p>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (store.confirm = null)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={confirmBtn} onclick={() => void store.doRemove(c, true)}>{T.delete}</button>
      </div>
    </div>
  </div>
{/if}

{#if fp.orgDialog}<GenomesDialog d={fp.orgDialog} />{/if}

<style>
  .ctl {
    position: relative;
    display: inline-flex;
  }
  .orgbtn {
    max-width: 96px;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 24px;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .orgtxt {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .icon {
    position: relative;
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .dot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--sc-accent);
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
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
    background: var(--sc-hover, var(--sc-surface-2));
  }
  .menu .danger {
    color: var(--sc-danger);
  }
  .mscroll {
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
  }
  .box {
    width: 14px;
    display: inline-flex;
    justify-content: center;
  }
  .mhead {
    padding: 4px var(--sc-s-2) 2px;
    color: var(--sc-muted);
    font-size: 12px;
  }
  .sep {
    height: 1px;
    margin: 4px 0;
    background: var(--sc-line-soft);
  }
  .files {
    min-height: 48px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
  }
  .files.deskover {
    outline: 2px dashed var(--sc-accent);
    outline-offset: -2px;
  }
  .targets {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 4px 0 8px;
    animation: slide 120ms ease-out;
  }
  @keyframes slide {
    from {
      transform: translateY(-6px);
      opacity: 0;
    }
  }
  .target {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 8px;
    border: 1px dashed var(--sc-accent);
    border-radius: var(--sc-r-sm);
    color: var(--sc-accent-ink);
    font-size: var(--sc-fs-sm);
  }
  .target.over {
    background: var(--sc-accent-soft);
  }
  .xfer {
    margin: 4px 0;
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
  .bar {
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
  .filtered,
  .empty {
    margin: 4px 6px;
    color: var(--sc-muted);
    font-size: 12px;
  }
  .err {
    display: block;
    margin: 2px 6px;
    color: var(--sc-danger);
    font-size: 12px;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    cursor: pointer;
  }
  .all {
    display: block;
    margin: 6px 6px 2px;
    font-size: 12px;
    color: var(--sc-muted);
  }
  .all:hover {
    color: var(--sc-link, var(--sc-accent-ink));
  }
  .ghead {
    position: sticky;
    top: 32px;
    z-index: 2;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 4px;
    padding: 4px 6px;
    border: 0;
    background: var(--sc-rail-bg, var(--sc-surface-2));
    color: var(--sc-ink-2);
    font: inherit;
    font-size: 12px;
    font-weight: var(--sc-fw-medium);
    text-align: left;
    cursor: pointer;
  }
  .gcount,
  .gmeta {
    color: var(--sc-muted);
    font-weight: normal;
    font-variant-numeric: tabular-nums;
  }
  .gmeta {
    margin-left: auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 26px;
    padding-right: 4px;
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
  }
  .row:hover,
  .row.sel,
  .row.twin {
    background: var(--sc-hover, var(--sc-surface-3));
  }
  .row.twin {
    outline: 1px solid var(--sc-line);
  }
  .row.flash {
    animation: flash 1.6s ease-out;
  }
  @keyframes flash {
    from {
      background: var(--sc-highlight, var(--sc-accent-soft));
    }
  }
  .row.dim {
    opacity: 0.55;
  }
  .row.folder.over {
    background: var(--sc-accent-soft);
    outline: 1px dashed var(--sc-accent);
  }
  .kind {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-muted);
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .na {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nb {
    flex: 0 0 auto;
    white-space: pre;
  }
  .rn {
    flex: 1 1 auto;
    min-width: 0;
    height: 22px;
    font-size: var(--sc-fs-sm);
  }
  .tag {
    flex: 0 0 auto;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 4px;
    border: 1px solid var(--sc-line-soft);
    border-radius: 3px;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: 11px;
    line-height: 15px;
  }
  .tag.guess {
    border-style: dashed;
    cursor: pointer;
  }
  .where {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--sc-muted);
  }
  .loc {
    display: inline-flex;
  }
  .size {
    min-width: 40px;
    text-align: right;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .more-wrap {
    position: relative;
    flex: 0 0 auto;
  }
  .more {
    width: 20px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    visibility: hidden;
  }
  .row:hover .more,
  .row:focus-within .more,
  .more[aria-expanded='true'] {
    visibility: visible;
  }
  .rowmenu {
    min-width: 160px;
  }
  .hid {
    margin: 2px 6px 4px;
    font-size: 12px;
    color: var(--sc-muted);
  }
  .details {
    margin: 2px 4px 6px 22px;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-1, none);
    font-size: 12px;
  }
  .dname {
    margin-bottom: 4px;
    font-weight: var(--sc-fw-medium);
    overflow-wrap: anywhere;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 8px;
    margin: 0 0 4px;
  }
  dt {
    color: var(--sc-muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .details p {
    margin: 2px 0 0;
  }
  .fp8 {
    margin-left: 6px;
  }
  .sub {
    display: block;
    color: var(--sc-ink-2);
  }
  .cite {
    font-style: italic;
  }
  .mut {
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgba(0, 0, 0, 0.3));
  }
  .dlg {
    width: min(440px, calc(100vw - 32px));
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .dhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .dhead h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
  }
  .dbody {
    color: var(--sc-ink-2);
  }
  .dfoot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
</style>
