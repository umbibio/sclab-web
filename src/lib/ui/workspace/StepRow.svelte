<!-- Step row (LayoutB.dc.html, Compact step selector): the workflow picker (hidden in view-only mode), the active
     workflow's slots whose condition holds as chips in its order, All steps (catalog on hover, click or Ctrl/Cmd+K),
     and the last step picked from the catalog that is not in the row.
     When the chips overflow, only the chip strip scrolls horizontally (no scrollbar; wheel and trackpad scroll it):
     a 24 px fade with a chevron marks each edge with hidden chips, and focus, the selected chip and the running chip
     scroll into view. The picker and All steps stay fixed. -->
<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { isCatalogToggle, isTypingTarget } from '../../util/keys';
  import { workflows } from '../../state/workflows.svelte';
  import Icon from '../Icon.svelte';
  import StepCatalog from './StepCatalog.svelte';
  import StepChip from './StepChip.svelte';
  import WorkflowPicker from './WorkflowPicker.svelte';

  const HOVER_OPEN_MS = 150;
  const HOVER_CLOSE_MS = 300;

  let catalog = $state<ReturnType<typeof StepCatalog>>();
  let openT: ReturnType<typeof setTimeout> | undefined;
  let closeT: ReturnType<typeof setTimeout> | undefined;

  // ---------------------------------------------------------------- chip strip scrolling
  const FADE = 24;
  let scroller = $state<HTMLDivElement>();
  let strip = $state<HTMLOListElement>();
  let canL = $state(false);
  let canR = $state(false);

  const running = $derived(steps.busy && steps.job.phase !== 'restoring' ? steps.job.step : '');

  function behavior(): ScrollBehavior {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  }

  function measure() {
    const el = scroller;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    canL = el.scrollLeft > 1;
    canR = el.scrollLeft < max - 1;
  }

  /** One chip at a time: bring the next chip hidden behind the fade on that side fully into view. */
  function step(dir: -1 | 1) {
    const el = scroller;
    if (!el || !strip) return;
    const view = el.getBoundingClientRect();
    const lis = [...strip.children] as HTMLElement[];
    let delta = 0;
    if (dir > 0) {
      const edge = view.right - FADE;
      for (const li of lis) {
        const d = li.getBoundingClientRect().right - edge;
        if (d > 8) {
          delta = d;
          break;
        }
      }
    } else {
      const edge = view.left + FADE;
      for (let i = lis.length - 1; i >= 0; i--) {
        const d = edge - lis[i].getBoundingClientRect().left;
        if (d > 8) {
          delta = -d;
          break;
        }
      }
    }
    if (!delta) delta = dir * el.clientWidth * 0.5;
    el.scrollBy({ left: delta, behavior: behavior() });
  }

  function reveal(key: string) {
    if (!key || !strip) return;
    const li = strip.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"]`);
    li?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: behavior() });
  }

  function onFocusIn(e: FocusEvent) {
    const li = (e.target as HTMLElement | null)?.closest?.('li');
    li?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: behavior() });
  }

  // vertical wheel scrolls the strip sideways; needs a non-passive listener to stop the page from scrolling
  $effect(() => {
    const el = scroller;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
      if ((d < 0 && el.scrollLeft <= 0) || (d > 0 && el.scrollLeft >= max - 1)) return;
      e.preventDefault();
      el.scrollLeft += d;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  $effect(() => {
    const el = scroller;
    const inner = strip;
    if (!el || !inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(inner);
    return () => ro.disconnect();
  });

  // chips added, removed or relabeled
  $effect(() => {
    void steps.row.map((it) => it.key + it.short).join();
    tick().then(measure);
  });

  $effect(() => {
    const key = steps.sel;
    tick().then(() => reveal(key));
  });

  $effect(() => {
    const key = running;
    if (key) tick().then(() => reveal(key));
  });

  const off = $derived(steps.offId && !steps.inRow(steps.offId) ? steps.item(steps.offId) : undefined);

  function clearHover() {
    clearTimeout(openT);
    clearTimeout(closeT);
    openT = closeT = undefined;
  }

  function pin() {
    clearHover();
    ui.catHovered = false;
    catalog?.focus();
  }

  function close() {
    clearHover();
    ui.closeCatalog();
  }

  function toggle() {
    clearHover();
    if (ui.catOpen) ui.closeCatalog();
    else ui.openCatalog(false);
  }

  function click() {
    if (ui.catOpen && ui.catHovered) pin();
    else toggle();
  }

  function enter(e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    clearTimeout(closeT);
    closeT = undefined;
    if (ui.catOpen || openT) return;
    // the page moved under a still pointer (a banner went): no hover yet, wait for the pointer itself to move
    if (e.type === 'pointerenter' && e.currentTarget instanceof HTMLButtonElement && !e.movementX && !e.movementY) return;
    openT = setTimeout(() => {
      openT = undefined;
      if (!ui.catOpen) ui.openCatalog(true);
    }, HOVER_OPEN_MS);
  }

  function leave() {
    clearTimeout(openT);
    openT = undefined;
    if (!ui.catOpen || !ui.catHovered) return;
    clearTimeout(closeT);
    closeT = setTimeout(() => {
      closeT = undefined;
      if (ui.catHovered) close();
    }, HOVER_CLOSE_MS);
  }

  function onKey(e: KeyboardEvent) {
    const typing = isTypingTarget(e.target);
    if (isCatalogToggle(e)) {
      if (ui.section !== 'analyze' || ui.viewOnly || steps.job.phase === 'restoring') return;
      e.preventDefault();
      toggle();
      return;
    }
    if (!ui.catOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    // a letter while the panel is hover-open moves focus to the search field, where the key lands
    if (ui.catHovered && !typing && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) pin();
  }

  function onDown(e: PointerEvent) {
    if (!ui.catOpen) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('[data-catalog]')) return;
    close();
  }

  onDestroy(clearHover);
</script>

<svelte:document onkeydown={onKey} onpointerdown={onDown} />

<div class="row" role="navigation" aria-label="Step selector" data-steprow="1">
  {#if workflows.active && !ui.viewOnly}
    <WorkflowPicker />
    <span class="divider" aria-hidden="true"></span>
  {/if}
  <div class="strip">
    <div class="scroll" bind:this={scroller} onscroll={measure}>
      <ol aria-label="Pipeline" bind:this={strip} onfocusin={onFocusIn}>
        {#each steps.row as it, i (it.key)}
          <li data-key={it.key}>
            {#if i > 0}<span class="conn" class:ok={steps.status(it.key) === 'ok'} aria-hidden="true"></span>{/if}
            <StepChip item={it} num={String(i + 1)} last />
          </li>
        {/each}
      </ol>
    </div>
    {#if canL}
      <button type="button" class="edge l" tabindex="-1" aria-label="Scroll steps left" onclick={() => step(-1)}>
        <Icon name="chevron-left" size={16} />
      </button>
    {/if}
    {#if canR}
      <button type="button" class="edge r" tabindex="-1" aria-label="Scroll steps right" onclick={() => step(1)}>
        <Icon name="chevron-right" size={16} />
      </button>
    {/if}
  </div>
  <span class="divider" aria-hidden="true"></span>
  <span data-catalog class="cat">
    <button
      type="button"
      class="btn btn-sm"
      data-sc={ui.catOpen ? 'btn-primary' : 'btn-secondary'}
      aria-expanded={ui.catOpen}
      aria-haspopup="dialog"
      data-tip="step-catalog"
      title="Ctrl K"
      onclick={click}
      onpointerenter={enter}
      onpointermove={(e) => {
        if (e.movementX || e.movementY) enter(e);
      }}
      onpointerleave={leave}
    >
      All steps
      <Icon name="chevron-down" size={16} />
    </button>
    {#if ui.catOpen}
      <StepCatalog
        bind:this={catalog}
        focusOnMount={!ui.catHovered}
        onenter={enter}
        onleave={leave}
        onpin={() => {
          if (ui.catHovered) {
            clearHover();
            ui.catHovered = false;
          }
        }}
      />
    {/if}
  </span>
  {#if off}
    <span class="off">
      <StepChip item={off} removable />
      <button
        type="button"
        class="x"
        data-sc="btn-icon"
        aria-label="Remove {off.label}"
        title="Remove"
        onclick={() => {
          if (steps.sel === off.key) steps.sel = steps.row[0]?.key ?? '';
          steps.offId = '';
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </span>
  {/if}
</div>

<style>
  .row {
    position: relative;
    z-index: 20;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: 40px;
    padding: 0 var(--sc-s-4);
    background: var(--sc-steprow-bg, var(--sc-surface));
    border-bottom: 1px solid var(--sc-steprow-line, var(--sc-line-soft));
  }
  .strip {
    position: relative;
    flex: 0 1 auto;
    align-self: stretch;
    min-width: 0;
    display: flex;
  }
  .scroll {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scroll-padding-inline: 24px;
    scrollbar-width: none;
  }
  .scroll::-webkit-scrollbar {
    display: none;
  }
  ol {
    display: flex;
    align-items: center;
    flex: 0 0 auto;
    /* room for the focus ring of the first and last chip */
    padding: 0 var(--sc-s-1);
  }
  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 24px;
    padding: 0;
    border: 0;
    display: flex;
    align-items: center;
    color: var(--sc-steprow-ink-2, var(--sc-muted));
    cursor: pointer;
  }
  .edge:hover {
    color: var(--sc-steprow-ink, var(--sc-ink));
  }
  .edge.l {
    left: 0;
    justify-content: flex-start;
    background: linear-gradient(to right, var(--sc-steprow-bg, var(--sc-surface)) 50%, transparent);
  }
  .edge.r {
    right: 0;
    justify-content: flex-end;
    background: linear-gradient(to left, var(--sc-steprow-bg, var(--sc-surface)) 50%, transparent);
  }
  li {
    display: flex;
    align-items: center;
  }
  .conn {
    display: block;
    flex: 0 0 auto;
    width: var(--sc-s-2);
    height: 2px;
    background: var(--sc-steprow-connector, var(--sc-line));
  }
  .conn.ok {
    background: var(--sc-steprow-ok, var(--sc-ok));
  }
  .divider {
    flex: 0 0 auto;
    width: 1px;
    height: 20px;
    margin: 0 var(--sc-s-1);
    background: var(--sc-steprow-divider, var(--sc-line-soft));
  }
  .cat {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
  }
  .off {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
  }
  .x {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-chip-num, var(--sc-muted));
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .off:has(:global([data-chip-st='current'])) .x {
    color: var(--sc-chip-current-num, var(--sc-accent-ink));
  }
  /* All steps: the step row's own secondary and primary (a dark or tinted band sets them) */
  .cat .btn[data-sc~='btn-secondary'] {
    background: var(--sc-steprow-btn-bg, var(--sc-surface));
    border-color: var(--sc-steprow-btn-line, var(--sc-line-strong));
    color: var(--sc-steprow-btn-ink, var(--sc-ink));
  }
  .cat .btn[data-sc~='btn-primary'] {
    background: var(--sc-steprow-primary, var(--sc-primary, var(--sc-ink)));
    color: var(--sc-steprow-on-primary, var(--sc-on-primary, var(--sc-on-accent)));
  }
</style>
