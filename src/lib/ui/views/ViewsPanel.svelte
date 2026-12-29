<!-- Views tab (LayoutB.dc.html, HANDOFF "Pinned views"): the PNG resolution (50–1200 dpi, default 200), then the pinned
     views and snapshots as cards: thumbnail, editable name, summary ("UMAP · 2D · leiden"), problem badges, Restore,
     Code (a dialog with the Python), PNG, move left/right, Copy link (a view link: viewLinks), delete. The card of the view shown in the current plot tab has the accent border.
     Thumbnails are drawn here from the open data, once Python is free; while a step runs they wait (a sweep). -->
<script lang="ts">
  import { MAIN, plots } from '../../state/plots.svelte';
  import { steps } from '../../state/steps.svelte';
  import { DPI_MAX, DPI_MIN, views, type ViewItem } from '../../state/views.svelte';
  import { ui } from '../../state/ui.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { viewLinks } from '../../state/viewLinks.svelte';
  import { VIEW_LINK_TEXT } from '../../state/viewLink';
  import Icon from '../Icon.svelte';
  import CodeDialog from './CodeDialog.svelte';

  let root = $state<HTMLDivElement>();
  /** the open Code dialog: the view's name and Python, and the button that opened it (focus returns there) */
  let codeDlg = $state<{ name: string; code: string; opener: HTMLElement } | null>(null);

  /** a Genes view's Code comes from Python (genes.code) */
  async function openCode(id: string, name: string, opener: HTMLElement) {
    try {
      const code = await views.codeOf(id);
      if (code) codeDlg = { name, code, opener };
    } catch (e) {
      toasts.push('error', `Can't show the code · ${toErrorInfo(e).message.split('\n')[0]}`);
    }
  }

  // draw missing or outdated thumbnails (they depend on the data, the views and the theme)
  $effect(() => {
    void views.items;
    void views.thumbs;
    void steps.busy;
    const el = root;
    if (el && !steps.busy) views.drawThumbs(el);
  });

  const busy = $derived(steps.busy);
  /** the view shown in the current plot tab */
  const shownId = $derived.by(() => {
    if (plots.current === MAIN || ui.section !== 'analyze') return '';
    const t = plots.active;
    return t?.kind === 'color' || t?.kind === 'genes' ? (t.view?.id ?? '') : '';
  });

  function rename(v: ViewItem, e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    views.rename(v.id, el.value);
    el.value = views.nameOf(views.items.find((x) => x.id === v.id) ?? v); // an empty name keeps the old one
  }

  function nameKey(e: KeyboardEvent, name: string) {
    const el = e.currentTarget as HTMLInputElement;
    if (e.key === 'Enter') el.blur();
    else if (e.key === 'Escape') {
      el.value = name;
      el.blur();
    }
  }
</script>

<div class="views" bind:this={root}>
  <label class="dpi">
    <span class="dpilabel">PNG resolution</span>
    <input
      name="views-dpi"
      class="field mono dpifield"
      data-sc="field"
      type="number"
      min={DPI_MIN}
      max={DPI_MAX}
      step="50"
      bind:value={views.dpiText}
      aria-label="PNG resolution, dpi"
    />
    <span class="muted">dpi</span>
    <span class="note">{DPI_MIN}–{DPI_MAX} · 100 = as on screen</span>
  </label>

  {#if !views.items.length}
    <p class="empty">No pinned views</p>
  {:else}
    <ul class="grid" aria-label="Pinned views">
      {#each views.items as v, i (v.id)}
        {@const snap = v.kind === 'snapshot'}
        {@const name = views.nameOf(v)}
        {@const summary = views.summary(v)}
        {@const badges = views.badges(v)}
        {@const blocked = v.kind === 'view' ? views.blocked(v) : ''}
        {@const thumb = v.kind === 'view' ? views.thumbs[v.id] : undefined}
        {@const url = v.kind === 'snapshot' ? v.url : (thumb?.url ?? '')}
        {@const waiting = v.kind === 'view' && !blocked && (busy || views.thumbStale(v))}
        <li class="card" class:cur={shownId === v.id}>
          <div class="thumb">
            {#if url}
              <img src={url} alt={summary} class:contain={snap} />
            {:else}
              <span class="nothumb" aria-hidden="true">{blocked || (waiting ? '' : 'No preview')}</span>
            {/if}
            {#if waiting && busy}
              <span class="wait" aria-hidden="true"><span class="track"><span class="sweep"></span></span></span>
            {/if}
          </div>
          <div class="info">
            <input name="view-name-{v.id}" class="field name" data-sc="field" value={name} aria-label="View name" onchange={(e) => rename(v, e)} onkeydown={(e) => nameKey(e, name)} />
            <span class="sum" title={summary}>{summary}</span>
            {#if snap}<span class="sub">Not saved in the file</span>{/if}
            {#if badges.length}
              <span class="badges">
                {#each badges as b (b.text)}
                  <span class="badge" title={b.tip || undefined}>
                    <Icon name="triangle-alert" size={12} /><span class="btext">{b.text}</span>
                  </span>
                {/each}
              </span>
            {/if}
            <div class="row">
              {#if v.kind === 'view'}
                <button
                  type="button"
                  class="btn btn-sm restore"
                  data-sc="btn-secondary"
                  disabled={!!blocked}
                  title={blocked || undefined}
                  onclick={() => views.restore(v.id)}
                >
                  Restore
                </button>
                <button type="button" class="icon-btn sm" data-sc="btn-icon" aria-label="Code for {name}" title="Code" onclick={(e) => openCode(v.id, name, e.currentTarget)}>
                  <Icon name="code" size={16} />
                </button>
              {:else}
                <span class="grow" aria-hidden="true"></span>
              {/if}
              <button
                type="button"
                class="icon-btn sm"
                data-sc="btn-icon"
                aria-label="PNG of {name}"
                title={v.kind === 'view' && (blocked || busy) ? (blocked || 'Waiting for step') : 'PNG'}
                disabled={v.kind === 'view' && (!!blocked || busy)}
                onclick={() => views.png(v.id)}
              >
                <Icon name="download" size={16} />
              </button>
            </div>
            <div class="row">
              <button type="button" class="icon-btn sm" data-sc="btn-icon" aria-label="Move left" title="Move left" disabled={i === 0} onclick={() => views.move(v.id, -1)}>
                <Icon name="chevron-left" size={16} />
              </button>
              <button
                type="button"
                class="icon-btn sm"
                data-sc="btn-icon"
                aria-label="Move right"
                title="Move right"
                disabled={i === views.items.length - 1}
                onclick={() => views.move(v.id, 1)}
              >
                <Icon name="chevron-right" size={16} />
              </button>
              <span class="grow" aria-hidden="true"></span>
              {#if v.kind === 'view'}
                <button
                  type="button"
                  class="icon-btn sm"
                  data-sc="btn-icon"
                  data-copy-link="view"
                  aria-label="{VIEW_LINK_TEXT.copyRow} to {name}"
                  aria-disabled={viewLinks.off ? true : undefined}
                  title={viewLinks.off || VIEW_LINK_TEXT.copyRow}
                  onclick={() => !viewLinks.off && void viewLinks.copyView(v.id)}
                >
                  <Icon name="link" size={16} />
                </button>
              {/if}
              <button type="button" class="icon-btn sm" data-sc="btn-icon" aria-label="Delete {name}" title="Delete" onclick={() => views.remove(v.id)}>
                <Icon name="trash-2" size={16} />
              </button>
            </div>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>
{#if codeDlg}
  <CodeDialog name={codeDlg.name} code={codeDlg.code} opener={codeDlg.opener} onclose={() => (codeDlg = null)} />
{/if}

<style>
  .views {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-md);
  }
  .dpi {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    color: var(--sc-ink);
  }
  .dpilabel {
    font-weight: var(--sc-fw-medium);
  }
  .dpifield {
    width: 88px;
  }
  .muted {
    color: var(--sc-muted);
  }
  .note {
    flex-basis: 100%;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .empty {
    margin: 0;
    color: var(--sc-muted);
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(144px, 1fr));
    gap: var(--sc-s-2);
  }
  .card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    box-sizing: border-box;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    overflow: hidden;
  }
  /* the view shown in the current plot tab (current item: accent) */
  .card.cur {
    border-color: var(--sc-accent);
    box-shadow: inset 0 0 0 1px var(--sc-accent);
  }
  .thumb {
    position: relative;
    flex: 0 0 auto;
    aspect-ratio: 288 / 176;
    line-height: 0;
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-plot-bg);
  }
  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .thumb img.contain {
    object-fit: contain;
  }
  .nothumb {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--sc-s-2);
    text-align: center;
    line-height: 16px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .wait {
    position: absolute;
    inset: 0;
    background: rgba(255, 255, 255, 0.6);
  }
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    overflow: hidden;
    background: var(--sc-gray-4);
  }
  .sweep {
    display: block;
    width: 30%;
    height: 100%;
    background: var(--sc-run);
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .sweep {
      animation: none;
    }
  }
  .info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-2);
  }
  .name {
    height: var(--sc-h-sm);
    padding: 0 6px;
    border-color: transparent;
    background: transparent;
    font-weight: var(--sc-fw-semibold);
  }
  .name:hover {
    border-color: var(--sc-line);
  }
  .name:focus {
    border-color: var(--sc-field);
    background: var(--sc-surface);
  }
  .sum {
    display: block;
    padding: 0 6px;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    display: block;
    padding: 0 6px;
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1) var(--sc-s-1) 0;
  }
  .badge {
    display: inline-flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    max-width: 100%;
    box-sizing: border-box;
    padding: 2px 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
  }
  .badge :global(svg) {
    flex: 0 0 auto;
    margin-top: 2px;
    color: var(--sc-warn);
  }
  .btext {
    min-width: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: var(--sc-s-1) var(--sc-s-1) 0;
  }
  .row + .row {
    padding-top: 0;
  }
  .restore {
    flex: 1 1 auto;
    min-width: 0;
  }
  .icon-btn.sm {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
  }
  .icon-btn:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .grow {
    flex: 1 1 auto;
  }
</style>
