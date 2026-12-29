<!-- Results tab of the inspector (LayoutB): a result picker (a menu grouped by kind, newest first) over the compact result view. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { kindOf } from '../../state/resultKinds';
  import { ranOnText } from '../../state/ranmarks';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import ResultView from './ResultView.svelte';
  import EnrichmentCompact from './EnrichmentCompact.svelte';
  import PcaCompact from './PcaCompact.svelte';
  import { VIEWER_TEXT } from '../../viewer/text';
  import { analyze } from '../../viewer/analyze.svelte';
  import { viewerMode } from '../../viewer/mode';

  const cur = $derived(results.current);
  /** "Ran on N cells" for a result of a step that ran before a Keep / Drop, else '' */
  const ranOn = (r: ResultInfo) => {
    const n = steps.ranOnResult(r.history_id);
    return n ? ranOnText(n) : '';
  };
  /** the viewer's gene list scores: temporary columns, rows of the Temporary group (SPEC §3.5); none in the app */
  type Score = (typeof analyze.scores)[number];
  const scores = $derived(viewerMode.byAddress ? analyze.scores : []);
  /** the score row picked (its plot tab opened): shown in the bar while no result is */
  let scorePick = $state<string | null>(null);
  const pickedScore = $derived(scores.find((x) => x.name === scorePick) ?? (cur ? null : (scores[scores.length - 1] ?? null)));
  type Row = { r: ResultInfo; s?: undefined } | { s: Score; r?: undefined };
  /** newest first, grouped by kind (the list is in uns order, so later keys are newer); the viewer's temporary
   *  results first, in a group of their own ("Temporary · n", SPEC §3.5): DEs, then gene list scores */
  const groups = $derived.by(() => {
    const out: { label: string; items: Row[] }[] = [];
    const temp: Row[] = [...results.list.filter((r) => r.temporary).map((r) => ({ r })), ...[...scores].reverse().map((s) => ({ s }))];
    if (temp.length) out.push({ label: VIEWER_TEXT.temporaryGroup(temp.length), items: temp });
    for (const r of [...results.list].reverse()) {
      if (r.temporary) continue;
      const label = kindOf(r).label;
      let g = out.find((x) => x.label === label);
      if (!g) out.push((g = { label, items: [] }));
      g.items.push({ r });
    }
    return out;
  });
  const shownScore = $derived(scorePick !== null || !cur ? pickedScore : null);
  // a result picked elsewhere (View results, a tab): the bar shows it
  $effect(() => {
    void cur?.key;
    scorePick = null;
  });

  let open = $state(false);

  function choose(key: string) {
    scorePick = null;
    results.pick(key);
    open = false;
  }
  function chooseScore(name: string) {
    scorePick = name;
    analyze.showScore(name);
    open = false;
  }
  function docDown(e: PointerEvent) {
    if (open && !(e.target as HTMLElement | null)?.closest?.('[data-res-menu]')) open = false;
  }
  function docKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />

{#if cur || shownScore}
  <div class="bar" data-res-menu="1">
    {#if shownScore}
      <button type="button" class="pick btn" data-sc="btn-secondary" aria-haspopup="menu" aria-expanded={open} aria-label="Result: {shownScore.name}" onclick={() => (open = !open)}>
        <span class="name">{shownScore.name}</span>
        <span class="meta">{VIEWER_TEXT.scoreRow(shownScore.found, shownScore.asked)}</span>
        <Icon name="chevron-down" size={14} style="color:var(--sc-ink-2)" />
      </button>
    {:else if cur}
      <button type="button" class="pick btn" data-sc="btn-secondary" aria-haspopup="menu" aria-expanded={open} aria-label="Result: {cur.name}" onclick={() => (open = !open)}>
        <Icon name={kindOf(cur).icon} size={16} style="color:var(--sc-ink-2)" />
        <span class="name">{cur.name}</span>
        <span class="meta">{results.created(cur)}</span>
        <Icon name="chevron-down" size={14} style="color:var(--sc-ink-2)" />
      </button>
      {#if ranOn(cur)}<div class="ranon">{ranOn(cur)}</div>{/if}
    {/if}
    {#if open}
      <div class="menu" role="menu" aria-label="Results">
        {#each groups as g (g.label)}
          <span class="head" role="presentation">{g.label}</span>
          {#each g.items as it (it.r ? it.r.key : `score:${it.s.name}`)}
            {#if it.r}
              {@const r = it.r}
              <button type="button" data-sc="row" role="menuitemradio" aria-checked={!shownScore && r.key === cur?.key} class="item" class:on={!shownScore && r.key === cur?.key} onclick={() => choose(r.key)}>
                <span class="iname">{r.name}</span>
                <span class="meta">{[results.created(r) || r.key, ranOn(r)].filter(Boolean).join(' · ')}</span>
              </button>
            {:else}
              {@const sc = it.s}
              <button type="button" data-sc="row" role="menuitemradio" aria-checked={shownScore?.name === sc.name} class="item" class:on={shownScore?.name === sc.name} data-res-score={sc.name} onclick={() => chooseScore(sc.name)}>
                <span class="iname">{sc.name}</span>
                <span class="meta">{VIEWER_TEXT.scoreRow(sc.found, sc.asked)}</span>
              </button>
            {/if}
          {/each}
        {/each}
      </div>
    {/if}
  </div>
  {#if !shownScore && cur}
    <div class="host">
      {#key cur.key}{#if cur.kind === 'enrichment'}<EnrichmentCompact info={cur} />{:else if cur.kind === 'pca'}<PcaCompact />{:else}<ResultView info={cur} size="compact" />{/if}{/key}
    </div>
  {/if}
{/if}

<style>
  .bar {
    position: relative;
    z-index: 5;
    flex: 0 0 auto;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .pick {
    width: 100%;
    justify-content: flex-start;
    gap: var(--sc-s-2);
    padding: 0 var(--sc-s-2);
    height: var(--sc-h-sm);
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: left;
    font-weight: var(--sc-fw-semibold);
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .ranon {
    margin-top: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% - var(--sc-s-1));
    left: var(--sc-s-3);
    right: var(--sc-s-3);
    max-height: 360px;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .head {
    display: block;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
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
    cursor: pointer;
  }
  .item.on {
    background: var(--sc-accent-soft);
  }
  .iname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-regular);
  }
  .item.on .iname {
    font-weight: var(--sc-fw-semibold);
  }
  .host {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
</style>
