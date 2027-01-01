<!-- Header block of a result view (ResultView.dc.html): kind icon, name, time, icon actions (Open in History & tables in the
     inspector, Export menu, Code, Delete with a confirm) and a one-line parameter summary. Export: this contrast as CSV
     as the table shows it (search, cut-off or box, sort, visible columns), with its row count; every row of the contrast
     too while the table shows fewer; all contrasts as Excel (a job, steps.exportExcel; not in the viewer). A viewer
     pseudobulk result: its samples per side after the settings (a second line in the inspector) and what wasn't tested
     (viewer-first-slice.md §2.6, §3). -->
<script lang="ts">
  import GlossaryText from '../common/GlossaryText.svelte';
  import { tick } from 'svelte';
  import type { ResultInfo } from '../../backend';
  import { xlsxSizeText } from '../../sizing';
  import { fmtInt } from '../../state/clock.svelte';
  import { groupParts, kindOf } from '../../state/resultKinds';
  import { notTestedLines } from '../../viewer/notTested';
  import { isPseudobulk, METHOD_NAME } from '../../viewer/pseudobulk';
  import { VIEWER_TEXT as T } from '../../viewer/text';
  import { PE_TEXT } from '../../periodic';
  import { results } from '../../state/results.svelte';
  import { exportingText, steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import { viewerMode } from '../../viewer/mode';

  let { info, size }: { info: ResultInfo; size: 'compact' | 'full' } = $props();

  /** the published viewer: results read only (no History & tables, no delete; export is CSV only) */
  const viewer = viewerMode.on;

  const kind = $derived(kindOf(info));
  const full = $derived(size === 'full');
  const created = $derived(results.created(info));
  const exporting = $derived(results.exporting === info.key || steps.job.export?.key === info.key);
  const busy = $derived(steps.busy);
  const busyWhy = $derived(steps.job.export ? exportingText(steps.job.export) : 'Step running');
  const noDelete = $derived(ui.viewOnly ? 'View only' : busy ? busyWhy : '');
  const xlsxLabel = $derived(['All contrasts', 'Excel', xlsxSizeText(info.n_rows)].filter(Boolean).join(' · '));

  /** "donor · 4 vs 20 samples": the contrast shown ('' not a viewer pseudobulk run) */
  const samples = $derived.by(() => {
    const key = info.params.sample_key;
    const n = info.samples?.[results.view(info.key)?.group ?? info.groups[0]];
    return info.temporary && key && n ? `${String(key)} · ${T.countLine(n[0], n[1])}` : '';
  });
  /** the settings line; the viewer names a pseudobulk method as its form does ("limma", not "pseudobulk_limma") */
  const settings = $derived.by(() => {
    const m = String(info.params.method ?? '').replace(/^pseudobulk_/, '');
    return kind.summary(viewer && isPseudobulk(m) ? { ...info, params: { ...info.params, method: METHOD_NAME[m] } } : info);
  });
  const notTested = $derived(info.temporary ? notTestedLines(info.skipped.map((s) => ({ group: groupParts(s.group).cnd, reason: s.reason }))) : []);

  const nRows = (n: number) => `${fmtInt(n)} ${n === 1 ? 'row' : 'rows'}`;
  const view = $derived(results.view(info.key));
  const shownN = $derived(results.shownRows(info));
  /** rows of the contrast before search, cut-off and box (fetched when the menu opens) */
  let allN = $state<number | null>(null);
  const filtered = $derived(
    !!view && (view.q.trim() !== '' || !!results.brushOf(info.key, view.group, view.identity) || (allN !== null && shownN !== null && shownN < allN)),
  );
  /** Periodic genes: no contrasts; its menu is Copy genes and "Download CSV · 412 rows" */
  const periodic = $derived(info.kind === 'periodic_genes' ? (info.periodic ?? null) : null);
  const csvLabel = $derived(periodic ? PE_TEXT.csv(shownN ?? (view?.group === 'all' ? periodic.n_genes : periodic.n_periodic)) : `This contrast · CSV${shownN === null ? '' : ` · ${nRows(shownN)}`}`);
  const allLabel = $derived(`This contrast · all rows · CSV${allN === null ? '' : ` · ${nRows(allN)}`}`);
  function copyGenes() {
    closeMenu(true);
    results.copyGenes(info);
  }

  let confirming = $state(false);
  let menuOpen = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();

  const items = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  async function openMenu() {
    confirming = false;
    menuOpen = true;
    allN = null;
    if (view) results.groupSize(info, view).then((n) => (allN = n), () => {});
    await tick();
    items()[0]?.focus();
  }
  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) trigger?.focus();
  }
  function menuKey(e: KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let j = -1;
    if (e.key === 'ArrowDown') j = (i + 1) % list.length;
    else if (e.key === 'ArrowUp') j = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    else if (e.key === 'Tab') closeMenu(false);
    if (j >= 0) {
      e.preventDefault();
      list[j]?.focus();
    }
  }
  function csv(all: boolean) {
    closeMenu(true);
    results.exportCsv(info, all);
  }
  function excel() {
    closeMenu(true);
    steps.exportExcel(info);
  }

  function openFull() {
    results.pick(info.key);
    ui.closePeek();
    ui.goto('data');
    ui.secTab = 'results';
  }

  async function del() {
    confirming = false;
    await results.remove(info);
  }

  function docDown(e: PointerEvent) {
    const t = e.target as HTMLElement | null;
    if (confirming && !t?.closest?.('[data-del]')) confirming = false;
    if (menuOpen && !t?.closest?.('[data-export]')) closeMenu(false);
  }
  function docKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (confirming) {
      e.stopPropagation();
      confirming = false;
    }
    if (menuOpen) {
      e.stopPropagation();
      closeMenu(true);
    }
  }
</script>

<!-- Escape in the capture phase on window: it runs before the floating inspector's document handler, and stopping
     it there keeps one Escape from also closing the inspector -->
<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={docKey} />

<header class="head" class:full>
  <div class="line">
    <Icon name={kind.icon} size={16} style="color:var(--sc-ink-2)" />
    <h3 title={info.name}><GlossaryText text={info.name} /></h3>
    {#if created}<span class="time sc-num">{created}</span>{/if}
    <span class="grow" aria-hidden="true"></span>
    {#if !full && !viewer}
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Open in History & tables" title="Open in History & tables" onclick={openFull}>
        <Icon name="history" size={16} />
      </button>
    {/if}
    {#if kind.exportable}
      <span class="popwrap" data-export="1">
        <button
          bind:this={trigger}
          type="button"
          data-sc="btn-icon"
          class="icon-btn"
          aria-label="Export"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={busy ? busyWhy : 'Export'}
          disabled={busy || !!results.exporting}
          aria-busy={exporting}
          onclick={() => (menuOpen ? closeMenu(false) : openMenu())}
        >
          <Icon name="download" size={16} />
        </button>
        {#if menuOpen}
          <!-- svelte-ignore a11y_interactive_supports_focus -->
          <div class="menu" role="menu" aria-label="Export" bind:this={menu} onkeydown={menuKey}>
            {#if periodic}
              <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={copyGenes}>{PE_TEXT.copy}</button>
              <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => csv(false)}>{csvLabel}</button>
            {:else}
              <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => csv(false)}>{csvLabel}</button>
              {#if filtered}
                <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => csv(true)}>{allLabel}</button>
              {/if}
              {#if !viewer}
                <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" disabled={!steps.canExport} onclick={excel}>{xlsxLabel}</button>
              {/if}
            {/if}
          </div>
        {/if}
      </span>
    {/if}
    <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Code" title="Copy code" onclick={() => results.copyCode(info)}>
      <Icon name="code" size={16} />
    </button>
    {#if kind.deletable && !viewer}
      <span class="delwrap" data-del="1">
        <button
          type="button"
          data-sc="btn-icon"
          class="icon-btn"
          aria-label="Delete"
          aria-haspopup="dialog"
          aria-expanded={confirming}
          title={noDelete || 'Delete'}
          disabled={!!noDelete}
          onclick={() => {
            menuOpen = false;
            confirming = !confirming;
          }}
        >
          <Icon name="trash-2" size={16} />
        </button>
        {#if confirming}
          <div class="confirm" role="alertdialog" aria-label="Delete {info.name}">
            <strong>Delete {info.name}?</strong>
            <span class="cap">Removes {info.key} from the dataset</span>
            <div class="act">
              <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (confirming = false)}>Cancel</button>
              <button type="button" class="btn" data-sc="btn-danger" onclick={del}>Delete</button>
            </div>
          </div>
        {/if}
      </span>
    {/if}
  </div>
  {#if samples && full}
    <p class="summary" class:whole={viewer}>{settings} · <span title={T.countTip} data-result-samples>{samples}</span></p>
  {:else}
    <p class="summary" class:whole={viewer} title={settings} data-result-settings>{settings}</p>
    {#if samples}<p class="summary whole" title={T.countTip} data-result-samples>{samples}</p>{/if}
  {/if}
  {#each notTested as l (l.text)}<p class="stale" title={l.title} data-result-nottested>{l.text}</p>{/each}
  {#if periodic?.stale}<p class="stale" data-stale>{PE_TEXT.stale(periodic.time_key)}</p>{/if}
</header>

<style>
  .head {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-1) var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head.full {
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-2);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  h3 {
    flex: 0 1 auto;
    min-width: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .full h3 {
    font-size: var(--sc-fs-lg);
  }
  .time {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
  }
  .summary {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-right: var(--sc-s-2);
  }
  .full .summary {
    padding-right: 0;
  }
  /* the samples, and in the viewer the settings (a layer's name), wrap and are never cut */
  .summary.whole {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .stale {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-warn-ink);
  }
  .delwrap,
  .popwrap {
    position: relative;
    display: flex;
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    min-width: 220px;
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
  .item:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .confirm {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    width: 300px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) var(--sc-s-4);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .confirm strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .confirm .cap {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .act {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-2);
  }
  .icon-btn:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
