<!-- Slot strip (WorkflowEditor.dc.html): the workflow's slots in order as compact chips (number, label, a condition
     mark, an issue dot), wrapping. Click selects (and focuses) a chip; drag reorders, or the keyboard (util/reorder: a
     chip focused, Space picks it up, ← → move it, Space or Enter drops it, Esc cancels; a polite live region says each
     step). Add step opens a catalog of the installed steps and inserts after the selected slot. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { editor } from '../../state/editor.svelte';
  import Icon from '../Icon.svelte';

  const WHEN_TIP: Record<string, string> = { has_batches: 'Only with batches', has_counts: 'Only with counts' };

  let ol = $state<HTMLOListElement>();
  let catOpen = $state(false);
  let catQuery = $state('');
  let catInput = $state<HTMLInputElement>();

  const d = $derived(editor.draft!);
  const editable = $derived(!editor.readOnly);
  const canEdit = $derived(editable && !editor.locked);
  const sel = $derived(Math.max(0, Math.min(editor.sel, d.steps.length - 1)));

  const chips = $derived(
    d.steps.map((s, i) => {
      const mine = editor.issues.filter((q) => q.slot === i);
      const bad = mine.some((q) => q.level === 'error');
      const warn = !bad && mine.length > 0;
      const label = editor.slotLabel(i);
      const when = s.when ? (WHEN_TIP[s.when] ?? s.when) : '';
      return {
        i,
        label,
        when,
        missing: !editor.stepOf(s.step),
        bad,
        warn,
        tip: [label, when, ...mine.map((q) => q.message)].filter(Boolean).join(' · '),
        aria: `${i + 1} ${label}${when ? `, ${when.toLowerCase()}` : ''}${bad ? ', has errors' : warn ? ', has warnings' : ''}`,
      };
    }),
  );

  /** Focus the chip at `i` (after a move, focus follows the chip). */
  export async function focusChip(i: number) {
    await tick();
    ol?.querySelector<HTMLElement>(`[data-slot="${i}"]`)?.focus();
  }

  function pick(i: number, e: MouseEvent) {
    if (justDragged) return;
    editor.sel = i;
    (e.currentTarget as HTMLElement).focus();
  }

  // ---- drag to reorder: pointer capture once the pointer moved 5 px; the drop mark sits before chip `to` ----
  let drag = $state<{ from: number; to: number } | null>(null);
  let d0: { from: number; x: number; y: number; on: boolean } | null = null;
  let justDragged = false;
  const dragging = $derived(!!drag && drag.to !== drag.from && drag.to !== drag.from + 1);
  /** a keyboard grab's drop mark: before chip `kslot` (-1: none) */
  const kslot = $derived(editor.kbd.slot);

  async function chipKey(e: KeyboardEvent, i: number) {
    const was = editor.kbd.grab;
    if (!editor.reorderKey(i, e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (was && !editor.kbd.grab && was.to !== was.from) {
      // dropped: the slot and the focus follow it
      await editor.idle();
      void focusChip(was.to);
    }
  }

  function dropIndex(x: number, y: number) {
    const bs = ol?.querySelectorAll('[data-slot]') ?? [];
    let n = 0;
    bs.forEach((b, i) => {
      const r = b.getBoundingClientRect();
      if (y > r.bottom + 4) n = i + 1;
      else if (y >= r.top - 4 && x > (r.left + r.right) / 2) n = i + 1;
    });
    return n;
  }
  function down(e: PointerEvent) {
    if (e.button !== 0 || !canEdit) return;
    const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-slot]');
    if (!b) return;
    d0 = { from: Number(b.dataset.slot), x: e.clientX, y: e.clientY, on: false };
  }
  function move(e: PointerEvent) {
    if (!d0) return;
    if (!d0.on) {
      if (Math.abs(e.clientX - d0.x) + Math.abs(e.clientY - d0.y) < 5) return;
      d0.on = true;
      try {
        ol?.setPointerCapture(e.pointerId);
      } catch {
        /* capture refused */
      }
    }
    const to = dropIndex(e.clientX, e.clientY);
    if (!drag || drag.to !== to) drag = { from: d0.from, to };
  }
  async function up(e: PointerEvent, drop: boolean) {
    const g = d0;
    const cur = drag;
    d0 = null;
    drag = null;
    if (!g?.on) return;
    try {
      ol?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    justDragged = true;
    setTimeout(() => (justDragged = false), 0);
    if (drop && cur) {
      const j = cur.to > cur.from ? cur.to - 1 : cur.to;
      if (await editor.move(cur.from, j)) void focusChip(j);
    }
  }

  // ---- Add step: the installed steps by category; "in workflow ×2" counts slots of that step ----
  const ORDER = ['pipeline', 'processing', 'analysis', 'annotation'];
  const groups = $derived.by(() => {
    const q = catQuery.trim().toLowerCase();
    const by = new Map<string, { name: string; label: string; count: number }[]>();
    for (const st of [...editor.catalog].sort((a, b) => a.order - b.order)) {
      if (st.hidden || !editor.stepOf(st.name)) continue;
      if (q && !st.label.toLowerCase().includes(q) && !st.name.toLowerCase().includes(q)) continue;
      const c = (st.category || 'other').toLowerCase();
      if (!by.has(c)) by.set(c, []);
      by.get(c)!.push({ name: st.name, label: st.label, count: d.steps.filter((s) => s.step === st.name).length });
    }
    const rank = (c: string) => (ORDER.indexOf(c) < 0 ? 99 : ORDER.indexOf(c));
    return [...by.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([c, rows]) => ({ label: c.charAt(0).toUpperCase() + c.slice(1), rows }));
  });

  // the popover is fixed-positioned under Add step, kept 8 px inside the viewport (the pane never scrolls for it)
  const CAT_W = 360;
  const CAT_H = 440;
  const MARGIN = 8;
  let catBtn = $state<HTMLButtonElement>();
  let catPos = $state({ top: 0, left: 0, maxH: CAT_H });
  function place() {
    const r = catBtn?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(CAT_W, window.innerWidth - 2 * MARGIN);
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - MARGIN - w));
    const below = window.innerHeight - MARGIN - (r.bottom + MARGIN);
    const above = r.top - 2 * MARGIN;
    // opens upward when there is little room below and more above
    if (below < 240 && above > below) {
      const maxH = Math.min(CAT_H, above);
      catPos = { top: r.top - MARGIN - maxH, left, maxH };
    } else catPos = { top: r.bottom + MARGIN, left, maxH: Math.min(CAT_H, Math.max(160, below)) };
  }
  $effect(() => {
    if (!catOpen) return;
    const on = () => place();
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, true);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('scroll', on, true);
    };
  });

  async function toggleCat() {
    catOpen = !catOpen;
    catQuery = '';
    if (catOpen) {
      place();
      await tick();
      catInput?.focus({ preventScroll: true });
    }
  }

  // ---- a wrapped strip: the connector before the first chip of a row is hidden (it keeps its width, so the wrap
  // doesn't change) ----
  let rowStarts = $state<number[]>([]);
  function measure() {
    const lis = [...(ol?.querySelectorAll<HTMLElement>('li[data-i]') ?? [])];
    const out: number[] = [];
    for (let k = 1; k < lis.length; k++) if (lis[k].offsetTop > lis[k - 1].offsetTop + 2) out.push(Number(lis[k].dataset.i));
    if (out.join() !== rowStarts.join()) rowStarts = out;
  }
  $effect(() => {
    void chips;
    if (!ol) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(ol);
    void tick().then(measure);
    return () => ro.disconnect();
  });
  async function add(step: string) {
    catOpen = false;
    catQuery = '';
    await editor.add(step);
    void focusChip(editor.sel);
  }
  function docDown(e: PointerEvent) {
    if (catOpen && !(e.target as HTMLElement | null)?.closest?.('[data-ed-cat]')) catOpen = false;
  }
  // capture phase on window: runs before other Escape handlers, and stops it there
  function winKey(e: KeyboardEvent) {
    if (catOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      catOpen = false;
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} />

<div class="row">
  <ol
    bind:this={ol}
    aria-label="Steps"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={(e) => up(e, true)}
    onpointercancel={(e) => up(e, false)}
  >
    {#each chips as c (c.i)}
      <li data-i={c.i}>
        {#if c.i > 0}<span class="conn" class:rowstart={rowStarts.includes(c.i)} aria-hidden="true"></span>{/if}
        {#if (dragging && drag!.to === c.i) || kslot === c.i}<span class="drop" class:first={c.i === 0} aria-hidden="true"></span>{/if}
        <button
          type="button"
          data-sc="pipe"
          data-slot={c.i}
          class:on={c.i === sel}
          class:missing={c.missing}
          class:grab={canEdit}
          class:dragged={(!!drag && dragging && drag.from === c.i) || editor.kbd.id === String(c.i)}
          aria-pressed={c.i === sel}
          aria-label={c.aria}
          title={c.tip}
          onclick={(e) => pick(c.i, e)}
          onkeydown={(e) => chipKey(e, c.i)}
          onkeyup={(e) => e.key === ' ' && canEdit && e.preventDefault()}
          onblur={() => editor.kbd.blur(String(c.i), { count: chips.length, label: c.label })}
        >
          <span class="num">{c.i + 1}</span>
          <span class="lbl">{c.label}</span>
          {#if c.when}<span class="when" title={c.when}><Icon name="split" size={12} /></span>{/if}
          {#if c.bad || c.warn}<span class="dot" class:bad={c.bad} role="img" aria-label={c.bad ? 'Errors' : 'Warnings'}></span>{/if}
        </button>
      </li>
    {/each}
    {#if (dragging && drag!.to === chips.length) || kslot === chips.length}<li class="endmark" aria-hidden="true"><span class="drop"></span></li>{/if}
  </ol>
  <!-- the keyboard reorder's messages ("UMAP, position 2 of 4") -->
  <div class="visually-hidden" role="status" aria-live="polite" data-reorder-live>{editor.kbd.live}</div>
  {#if editable}
    <span class="cat" data-ed-cat="1">
      <button
        bind:this={catBtn}
        type="button"
        class="btn btn-sm"
        data-sc={catOpen ? 'btn-primary' : 'btn-secondary'}
        aria-haspopup="dialog"
        aria-expanded={catOpen}
        disabled={editor.locked}
        onclick={toggleCat}
      >
        <Icon name="plus" size={14} />Add step
      </button>
      {#if catOpen}
        <div class="panel" role="dialog" aria-label="Add step" style:top="{catPos.top}px" style:left="{catPos.left}px" style:max-height="{catPos.maxH}px">
          <div class="search">
            <span class="wrap">
              <input name="workflow-step-search" bind:this={catInput} class="field" data-sc="field" type="search" placeholder="Search steps" aria-label="Search steps" autocomplete="off" bind:value={catQuery} />
              <Icon name="search" size={16} class="search-ico" />
            </span>
          </div>
          <div class="list">
            {#each groups as g (g.label)}
              <div role="group" aria-label={g.label}>
                <span class="head">{g.label}</span>
                {#each g.rows as r (r.name)}
                  <button type="button" data-sc="row" class="crow" onclick={() => add(r.name)}>
                    <span class="clbl">{r.label}</span>
                    {#if r.count}<span class="meta">in workflow{r.count > 1 ? ` ×${r.count}` : ''}</span>{/if}
                  </button>
                {/each}
              </div>
            {/each}
            {#if !groups.length}<p class="empty">No steps match</p>{/if}
          </div>
        </div>
      {/if}
    </span>
  {/if}
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: var(--sc-s-1) 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    row-gap: var(--sc-s-2);
    min-width: 0;
  }
  li {
    position: relative;
    display: flex;
    align-items: center;
  }
  .conn {
    display: block;
    flex: 0 0 auto;
    width: var(--sc-s-2);
    height: 2px;
    background: var(--sc-line);
  }
  .conn.rowstart {
    visibility: hidden;
  }
  .drop {
    position: absolute;
    top: -3px;
    bottom: -3px;
    left: 3px;
    width: 2px;
    border-radius: 1px;
    background: var(--sc-accent);
  }
  .drop.first {
    left: -5px;
  }
  .endmark {
    width: var(--sc-s-2);
    height: var(--sc-h-sm);
  }
  button[data-slot] {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    flex: 0 0 auto;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line);
    background: var(--sc-surface);
    color: var(--sc-ink);
    cursor: pointer;
    white-space: nowrap;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    touch-action: none;
  }
  button[data-slot].grab {
    cursor: grab;
  }
  button[data-slot].missing {
    border-style: dashed;
    border-color: var(--sc-line-strong);
    background: var(--sc-surface-2);
    color: var(--sc-faint);
  }
  button[data-slot].on {
    background: var(--sc-accent-soft);
    border: 1px solid var(--sc-accent);
    box-shadow: inset 0 0 0 1px var(--sc-accent);
  }
  button[data-slot].dragged {
    opacity: 0.5;
  }
  .num {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    font-variant-numeric: tabular-nums;
    color: var(--sc-muted);
  }
  .on .num {
    color: var(--sc-accent-ink);
  }
  .missing .num {
    color: var(--sc-faint);
  }
  .lbl {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: normal;
    font-weight: var(--sc-fw-medium);
  }
  .on .lbl {
    font-weight: var(--sc-fw-semibold);
  }
  .when {
    display: inline-flex;
    color: var(--sc-muted);
  }
  .dot {
    display: inline-block;
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--sc-warn);
  }
  .dot.bad {
    background: var(--sc-danger);
  }
  .cat {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .panel {
    position: fixed;
    z-index: 30;
    width: min(360px, calc(100vw - 16px));
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    overflow: hidden;
  }
  .search {
    flex: 0 0 auto;
    padding: var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .wrap {
    position: relative;
    display: block;
  }
  .wrap input {
    padding-left: 34px;
  }
  .wrap :global(.search-ico) {
    position: absolute;
    left: 10px;
    top: 50%;
    margin-top: -8px;
    color: var(--sc-muted);
    pointer-events: none;
  }
  .list {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-1) var(--sc-s-2);
  }
  .head {
    display: block;
    padding: var(--sc-s-3) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .crow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
  }
  .crow:hover,
  .crow:focus-visible {
    background: var(--sc-surface-sunk);
  }
  .clbl {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .empty {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-2);
    color: var(--sc-muted);
  }
</style>
