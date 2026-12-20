<!-- Job tray (designer spec 2026-12-17, the step queue): opened from the top bar's job button ("PCA · 2 queued"). The
     running job's card on top (JobCard: Cancel, Stop and its confirm), then the queued steps numbered ("2 · UMAP", muted
     "after Neighbors"), each with a drag handle to reorder (from the keyboard, util/reorder: the handle focused, Space
     picks it up, ↑ ↓ move it, Space or Enter drops it, Esc cancels; a polite live region says each step), × to remove
     and a ⋯ menu with
     "Remove this and later steps". A drop that would put a step before what it needs is refused: the card stays, with
     "UMAP needs Neighbors first". Header: "Clear queue" (no confirm; the settings stay in the panels). Steps the queue
     didn't run stay, dimmed, with their reason, "Run again" (queues or runs it) and ×. It holds every job's full card
     (docs/contracts/progress-strip.md): steps, exports, S3 and server saves, loads, switches and merges, restoring, and
     a failed S3 save's error mode; and the latest step failure ("PCA failed", its first line; opens the step, ×). -->
<script lang="ts">
  import { keysText } from '../../util/shortcuts';
  import { tick } from 'svelte';
  import { nb } from '../../nb';
  import { progress } from '../../state/progress.svelte';
  import { queue } from '../../state/queue.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { closeOnScroll, popoverPlace, portal } from '../common/popover';
  import Icon from '../Icon.svelte';
  import JobCard from './JobCard.svelte';

  const REFUSED_MS = 2500;

  let from = $state(-1);
  let over = $state(-1);
  let menu = $state('');
  let menuStyle = $state('');
  const MENU_W = 220;
  let refused = $state<{ key: string; text: string } | null>(null);
  let refusedT: ReturnType<typeof setTimeout> | undefined;

  /** the running job's card (any job), or a failed S3 save's error mode */
  const showJob = $derived(steps.busy || !!s3save.failed);
  const failed = $derived(progress.failed);

  function refuse(key: string, text: string) {
    clearTimeout(refusedT);
    refused = { key, text };
    refusedT = setTimeout(() => (refused = null), REFUSED_MS);
  }
  function moveTo(i: number, j: number) {
    const key = queue.keys[i];
    const why = queue.move(i, j);
    if (why) refuse(key, why);
  }
  function drop(j: number) {
    if (from >= 0 && from !== j) moveTo(from, j);
    from = over = -1;
  }
  function gripKey(e: KeyboardEvent, key: string) {
    const was = queue.kbd.grab;
    if (!queue.reorderKey(key, e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (was && !queue.kbd.grab) {
      // dropped: a refusal marks the card; focus follows the step to its place
      const i = queue.keys.indexOf(key);
      if (i === was.from && was.to !== was.from) refuse(key, queue.kbd.live);
      void tick().then(() => document.querySelector<HTMLElement>(`[data-queued="${CSS.escape(key)}"] .grip`)?.focus());
    }
  }
  const kg = $derived(queue.kbd.grab);
  /** The ⋯ menu is a popover at the end of <body> (the tray scrolls, so a menu in its flow needed a scroll to be seen):
   *  fixed to the button, above it when there's no room below; scrolling or a click outside closes it. */
  function toggleMenu(key: string, e: MouseEvent) {
    if (menu === key) {
      menu = '';
      return;
    }
    menuStyle = popoverPlace((e.currentTarget as HTMLElement).getBoundingClientRect(), window.innerWidth, window.innerHeight, MENU_W, 56);
    menu = key;
  }
  $effect(() => {
    if (!menu) return;
    return closeOnScroll('[data-tray-menu]', () => (menu = ''));
  });
  function docDown(e: PointerEvent) {
    if (menu && !(e.target as Element | null)?.closest?.('[data-tray-menu], [data-tray-more]')) menu = '';
  }
  function open(key: string) {
    ui.section = 'analyze';
    steps.pick(key);
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onresize={() => (menu = '')} />

<div class="tray" role="dialog" aria-label="Job queue" data-tray>
  {#if queue.keys.length}
    <div class="thead">
      <button type="button" class="quiet" data-clear-queue onclick={() => queue.clear()}>{QUEUE_TEXT.clear}</button>
    </div>
  {/if}
  {#if showJob}<JobCard />{/if}
  {#if failed}
    <div class="qcard failed" data-tray-failed={failed.key}>
      <Icon name="circle-x" size={14} style="color:var(--sc-danger)" />
      <button type="button" class="name" title={failed.line || undefined} onclick={() => open(failed.key)}>
        <span>{QUEUE_TEXT.failed(failed.label)}</span>
        {#if failed.line}<span class="after">{nb(failed.line)}</span>{/if}
      </button>
      <button type="button" class="ico" aria-label="Dismiss" onclick={() => progress.dismissFailure()}><Icon name="x" size={14} /></button>
    </div>
  {/if}
  <!-- the keyboard reorder's messages ("UMAP, position 2 of 4") -->
  <div class="visually-hidden" role="status" aria-live="polite" data-reorder-live>{queue.kbd.live}</div>
  {#if queue.keys.length}
    <ol class="list">
      {#each queue.keys as key, i (key)}
        {@const pos = queue.position(key)}
        {@const no = refused?.key === key ? refused.text : ''}
        <li
          class="qcard"
          class:over={(over === i && from !== i) || (!!kg && kg.to === i && kg.from !== i)}
          class:dragging={from === i || kg?.from === i}
          data-queued={key}
          draggable="true"
          title={no || undefined}
          ondragstart={(e) => {
            from = i;
            e.dataTransfer?.setData('text/plain', key);
          }}
          ondragover={(e) => {
            e.preventDefault();
            over = i;
          }}
          ondrop={(e) => {
            e.preventDefault();
            drop(i);
          }}
          ondragend={() => (from = over = -1)}
        >
          <span
            class="grip"
            role="button"
            tabindex="0"
            aria-label="Reorder {steps.label(key)}"
            title={`Drag or ${keysText('Space, then ↑ ↓')} to reorder`}
            onkeydown={(e) => gripKey(e, key)}
            onblur={() => queue.kbd.blur(key, { count: queue.keys.length, label: steps.label(key) })}
            ><Icon name="grip-vertical" size={14} /></span
          >
          <button type="button" class="name" onclick={() => open(key)}>
            <span>{QUEUE_TEXT.card(pos, steps.label(key))}</span>
            {#if queue.after(key)}<span class="after">{QUEUE_TEXT.after(queue.after(key))}</span>{/if}
          </button>
          <button type="button" class="ico" data-tray-more aria-label="More" aria-haspopup="menu" aria-expanded={menu === key} onclick={(e) => toggleMenu(key, e)}
            ><Icon name="ellipsis" size={14} /></button
          >
          {#if menu === key}
            <div class="menu" role="menu" data-tray-menu style={menuStyle} use:portal>
              <button
                type="button"
                role="menuitem"
                onclick={() => {
                  menu = '';
                  queue.removeFrom(key);
                }}>{QUEUE_TEXT.removeLater}</button
              >
            </div>
          {/if}
          <button type="button" class="ico" aria-label={QUEUE_TEXT.remove} title={QUEUE_TEXT.remove} onclick={() => queue.remove(key)}><Icon name="x" size={14} /></button>
          {#if no}<span class="refused" role="status">{no}</span>{/if}
        </li>
      {/each}
    </ol>
  {/if}
  {#if queue.notRun.length}
    <ol class="list">
      {#each queue.notRun as n (n.key)}
        <li class="qcard notrun" data-notrun-card={n.key}>
          <Icon name="minus" size={14} style="color:var(--sc-warn)" />
          <button type="button" class="name" onclick={() => open(n.key)}>
            <span>{n.label}</span>
            <span class="after">{QUEUE_TEXT.notRun(n.why)}</span>
          </button>
          <button type="button" class="quiet" data-run-again onclick={() => queue.add(n.key)}>{QUEUE_TEXT.runAgain}</button>
          <button type="button" class="ico" aria-label="Dismiss" onclick={() => queue.dismiss(n.key)}><Icon name="x" size={14} /></button>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .tray {
    position: absolute;
    z-index: 40;
    top: calc(100% + var(--sc-s-2));
    right: 0;
    width: 340px;
    max-height: 70vh;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2);
    background: var(--sc-surface);
    color: var(--sc-ink);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-body);
    white-space: normal;
    text-align: left;
  }
  .thead {
    display: flex;
    justify-content: flex-end;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .qcard {
    position: relative;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
  }
  .qcard.over {
    border-color: var(--sc-accent);
  }
  .qcard.dragging {
    opacity: 0.5;
  }
  .qcard.failed {
    border-color: var(--sc-danger-line);
    background: var(--sc-danger-soft);
  }
  .qcard.failed .name {
    color: var(--sc-danger-ink);
  }
  .qcard.notrun {
    opacity: 0.7;
    background: var(--sc-surface-2);
  }
  .grip {
    display: inline-flex;
    color: var(--sc-muted);
    cursor: grab;
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    display: inline-flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .after {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ico {
    width: 22px;
    height: 22px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: var(--sc-r-sm);
    background: none;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .ico:hover {
    border-color: var(--sc-line);
  }
  .quiet {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    cursor: pointer;
  }
  .quiet:hover {
    color: var(--sc-ink);
    text-decoration: underline;
  }
  .menu {
    position: fixed;
    z-index: 90;
    width: 220px;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    width: 100%;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    color: inherit;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--sc-surface-2);
  }
  .refused {
    flex-basis: 100%;
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
</style>
