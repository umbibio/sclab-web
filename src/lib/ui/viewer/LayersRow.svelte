<!-- The viewer tier's "Layers · <name>" row, first in the Plot and Analyze tabs, and its popover
     (layouts/specs/viewer-first-slice.md §1.2–§1.6, §8). Picks apply at once, for this page only. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { keepChars } from '../../plot/cutLabel';
  import { viewerLayers } from '../../viewer/layers.svelte';
  import { countsCaption, plotCaption, type Caption } from '../../viewer/layerPicks';
  import { python } from '../../viewer/python.svelte';
  import { VIEWER_TEXT as T } from '../../viewer/text';
  import Icon from '../Icon.svelte';

  const uid = $props.id();

  let wrap = $state<HTMLElement | null>(null);
  let button = $state<HTMLButtonElement | null>(null);
  let first = $state<HTMLSelectElement | null>(null);
  /** the pick last announced */
  let said = $state('');

  const off = $derived(viewerLayers.noMatrix);
  const plot = $derived(viewerLayers.plot);
  const counts = $derived(viewerLayers.counts);
  const ctx = $derived(viewerLayers.pickContext);
  const open = $derived(viewerLayers.open && !off);
  const captions = $derived<[Caption, Caption]>([plotCaption(ctx, plot), countsCaption(ctx, counts)]);
  const misfit = $derived(plot.misfit || counts.misfit);
  const notSet = $derived(!off && !viewerLayers.waiting && plot.layer === null);
  const name = $derived(off ? T.layersNone : viewerLayers.waiting ? T.layersWaiting : (plot.layer ?? T.layersNotSet));
  const shortName = $derived(name.length > 24 ? keepChars(name, 23) : name);
  const tip = $derived(off || (notSet ? T.setLayersFirst : misfit || (plot.layer ? T.layersTip(plot.layer, counts.layer) : undefined)));

  // the popover, however it opened: the focus on its first select
  $effect(() => {
    if (open) void tick().then(() => first?.focus());
  });

  function toggle() {
    if (off) return;
    viewerLayers.opener = null;
    viewerLayers.open = !viewerLayers.open;
    if (viewerLayers.open) python.hint();
  }

  /** Closed; `back`: the focus to what opened it, else the button. */
  function close(back: boolean) {
    const to = viewerLayers.opener?.isConnected ? viewerLayers.opener : button;
    viewerLayers.opener = null;
    viewerLayers.open = false;
    if (back) to?.focus();
  }

  function buttonKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' || off) return;
    e.preventDefault();
    viewerLayers.open = true;
    python.hint();
  }

  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation(); // not the inspector's peek
    close(true);
  }

  function outside(e: PointerEvent) {
    if (open && wrap && !wrap.contains(e.target as Node)) close(false);
  }

  /** Tabbing out closes it. */
  function leave(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (to && wrap && !wrap.contains(to)) close(false);
  }

  function pickPlot(v: string) {
    viewerLayers.userPlot = v;
    said = `${T.plotAndTest} ${v}`;
  }

  function pickCounts(v: string) {
    viewerLayers.userCounts = v === '' ? null : v;
    said = `${T.rawCounts} ${v || T.noneOption}`;
  }
</script>

<svelte:document onpointerdown={outside} />

<div class="row" data-layers-row bind:this={wrap}>
  <button
    type="button"
    class="btn btn-sm quiet"
    class:muted={off || viewerLayers.waiting}
    class:amber={notSet}
    data-sc="btn-quiet"
    data-layers-button
    bind:this={button}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-disabled={off ? true : undefined}
    title={tip}
    onclick={toggle}
    onkeydown={buttonKey}
  >
    {#if notSet || misfit}<span class="dot" aria-hidden="true"></span>{/if}
    <span>{T.layersTitle} · <span class="mono">{shortName}</span></span>
    <Icon name="chevron-down" size={14} />
  </button>
  <span class="visually-hidden" role="status">{said}</span>
  {#if open}
    <div class="pop" role="dialog" aria-label={T.layersTitle} tabindex="-1" data-layers-pop onkeydown={key} onfocusout={leave}>
      <p class="title">{T.layersTitle}</p>
      <p class="muted">{T.layersScope}</p>
      <label class="lbl" for="{uid}-plot">{T.plotAndTest}</label>
      <select class="field" data-sc="field" id="{uid}-plot" name="layers-plot" aria-describedby="{uid}-plot-cap" bind:this={first} value={plot.layer ?? ''} onchange={(e) => pickPlot(e.currentTarget.value)}>
        {#if plot.layer === null}<option value="" disabled selected>{T.chooseLayer}</option>{/if}
        {#each viewerLayers.names as n (n)}
          <option value={n}>{viewerLayers.option(n)}{viewerLayers.saysTestsOnly(n) ? T.testsOnlySuffix : ''}</option>
        {/each}
      </select>
      {@render caption(captions[0], `${uid}-plot-cap`)}
      <label class="lbl" for="{uid}-counts">{T.rawCounts}</label>
      <select class="field" data-sc="field" id="{uid}-counts" name="layers-counts" aria-describedby="{uid}-counts-cap" value={counts.layer ?? ''} onchange={(e) => pickCounts(e.currentTarget.value)}>
        <option value="">{T.noneOption}</option>
        {#each viewerLayers.names as n (n)}
          {@const k = viewerLayers.kind(n)}
          <option value={n} disabled={!!k && k !== 'counts'}>{viewerLayers.option(n)}</option>
        {/each}
      </select>
      {@render caption(captions[1], `${uid}-counts-cap`)}
    </div>
  {/if}
</div>

{#snippet caption(c: Caption, id: string)}
  <p class="cap" class:warn={c.tone === 'amber'} {id}>
    {#if c.tone === 'tag'}<span class="tag" title={c.tip}>{c.text}</span>{:else}{c.text}{/if}
  </p>
{/snippet}

<style>
  .row {
    position: relative;
    display: flex;
    align-items: center;
    height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .quiet {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
    max-width: 100%;
    border-color: transparent;
    background: transparent;
    white-space: nowrap;
  }
  .quiet.muted {
    color: var(--sc-muted);
  }
  .quiet.amber {
    color: var(--sc-warn-ink);
  }
  .dot {
    flex: none;
    width: var(--sc-s-2);
    height: var(--sc-s-2);
    border-radius: var(--sc-r-full);
    background: var(--sc-warn);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .pop {
    position: absolute;
    top: calc(100% + var(--sc-s-1));
    left: var(--sc-s-2);
    z-index: 40;
    width: 320px;
    max-width: calc(100% - var(--sc-s-4));
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  p {
    margin: 0;
  }
  .title {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .lbl {
    margin-top: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .cap {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .cap:empty {
    display: none;
  }
  .cap.warn {
    color: var(--sc-warn-ink);
  }
  .tag {
    display: inline-block;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
  }
</style>
