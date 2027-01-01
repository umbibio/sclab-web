<!-- Gene search shortcuts (LayoutB.dc.html after the plot state text, gsScVals; HANDOFF "Gene search in the plot
     area", Shortcuts). Split buttons: the body (kind icon + the columns: "leiden", "leiden × condition") opens a Genes
     tab for the gene (on a Genes tab: switches the tab in place; Cmd/Ctrl+click: a new tab), pressed when the current
     Genes tab shows it; the 18 px chevron zone edits it (hover after 150 ms, click, Enter / Space / ArrowDown): Violin ▸,
     Strip ▸, Trend ▸, Remove shortcut; Violin / Strip: Group by + Split by side by side (applies at once, stays open);
     Trend: the numbers (applies and closes). Every choice also plots, as a body click with the new settings (in place
     on a Genes tab, else its Genes tab; never a new tab; Violin / Strip picks wait 200 ms, the last one plots, the
     menu stays open over the loading plot); Remove does not. + adds (6 at most); trailing shortcuts fold into "+N" when `count` is short.
     Drag a body (4 px) to reorder, or from the keyboard (util/reorder): Space picks it up, ← → move it, Space or Enter
     drops it, Esc cancels; ↓ on a body opens its menu; a polite live region says what changed. Before the first body a lead-in
     "CD3E by" (the gene, mono, then " by" muted; `lead`); `count` says how many bodies show (PlotArea's plotRowFit). -->
<script lang="ts">
  import { isModClick } from '../../util/keys';
  import { onDestroy, tick } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { geneShortcuts } from '../../state/geneShortcuts.svelte';
  import {
    catColumns,
    nValues,
    SC_KINDS,
    SC_MAX,
    SC_SEARCH,
    scDropIndex,
    scLabel,
    scShort,
    SPLIT_NEEDS,
    splitOff,
    trendColumns,
    type Shortcut,
    type ShortcutKind,
  } from '../../state/genes';
  import { plots } from '../../state/plots.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import Icon from '../Icon.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import type { IconName } from '../icons';

  let { count = Infinity, lead = true }: { count?: number; lead?: boolean } = $props();

  const ICON: Record<ShortcutKind, IconName> = { violin: 'mark-violin', strip: 'mark-strip', trend: 'mark-trend' };

  const list = $derived(geneShortcuts.shown);
  const s = $derived(dataset.summary);
  const splitOk = $derived(!!runtime.env?.genes_split);

  // ---------------------------------------------------------------- "+N": the first `count` show
  const nShow = $derived(Math.max(0, Math.min(list.length, count)));
  const shown = $derived(list.slice(0, nShow));
  const hidden = $derived(list.slice(nShow));
  const gene = $derived(plots.geneNow);

  // ---------------------------------------------------------------- the menu
  type Menu = { anchor: string; target: string; sub: ShortcutKind | ''; how: 'hover' | 'click'; q: string };
  let menu = $state<Menu | null>(null);
  let wrap = $state<HTMLDivElement>();
  let menuEl = $state<HTMLDivElement>();
  let menuRight = $state(0);
  let subLeft = $state(false);
  let subTop = $state(0);
  let tOpen: ReturnType<typeof setTimeout> | undefined;
  let tClose: ReturnType<typeof setTimeout> | undefined;
  let tSub: ReturnType<typeof setTimeout> | undefined;
  const clearT = () => {
    clearTimeout(tOpen);
    clearTimeout(tClose);
    clearTimeout(tSub);
  };

  // a menu anchored to a shortcut that folded away moves to "+N"
  const anchor = $derived(menu && menu.anchor !== 'add' && menu.anchor !== 'more' && !shown.some((x) => x.id === menu!.anchor) ? 'more' : (menu?.anchor ?? ''));
  const tgt = $derived(menu ? (list.find((x) => x.id === menu!.target) ?? null) : null);
  const listMode = $derived(!!menu && anchor === 'more' && !tgt);
  const headOn = $derived(!!menu && anchor === 'more' && !!tgt);
  const sub = $derived(menu && !listMode ? menu.sub : '');
  const cur = $derived(tgt && tgt.kind === sub ? tgt : null);
  const cats = $derived(catColumns(s));
  const nums = $derived(trendColumns(s));
  const q = $derived(menu?.q.trim().toLowerCase() ?? '');
  const match = (c: string) => !q || c.toLowerCase().includes(q);
  const gBy = $derived(cur ? cur.col : geneShortcuts.defCat());
  const full = $derived(geneShortcuts.list.length >= SC_MAX);

  function place() {
    const a = wrap?.querySelector<HTMLElement>(`[data-gss-anchor="${CSS.escape(anchor)}"]`);
    if (!wrap || !a) return;
    menuRight = Math.max(0, wrap.clientWidth - (a.offsetLeft + a.offsetWidth));
  }

  async function openMenu(m: Menu, focusFirst = false) {
    clearT();
    menu = m;
    await tick();
    place();
    if (focusFirst) focusIn('l1', 0);
  }
  function close(refocus = false) {
    const a = anchor;
    clearT();
    menu = null;
    if (refocus) {
      const sel = a === 'add' ? '[data-gss-add]' : a === 'more' ? '[data-gss-more]' : `[data-gss-edit="${CSS.escape(a)}"]`;
      wrap?.querySelector<HTMLElement>(sel)?.focus();
    }
  }

  function editClick(id: string) {
    if (menu && menu.anchor === id && menu.how === 'click') return close();
    void openMenu({ anchor: id, target: id, sub: '', how: 'click', q: '' });
  }
  function addClick() {
    if (full) return;
    if (menu?.anchor === 'add') return close();
    void openMenu({ anchor: 'add', target: '', sub: '', how: 'click', q: '' });
  }
  function moreClick() {
    if (menu?.anchor === 'more') return close();
    void openMenu({ anchor: 'more', target: '', sub: '', how: 'click', q: '' });
  }
  function editKey(e: KeyboardEvent, open: () => void) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
      e.preventDefault();
      open();
      void tick().then(() => tick().then(() => focusIn('l1', 0)));
    }
  }

  // hover intent: open after 150 ms over a chevron, close 300 ms after leaving zone and menu (a clicked menu stays)
  function zoneEnter(id: string) {
    clearTimeout(tClose);
    if (menu && menu.how === 'click') return;
    if (menu?.anchor === id) return;
    clearTimeout(tOpen);
    tOpen = setTimeout(() => void openMenu({ anchor: id, target: id, sub: '', how: 'hover', q: '' }), 150);
  }
  function zoneLeave() {
    clearTimeout(tOpen);
    if (menu?.how !== 'hover') return;
    clearTimeout(tClose);
    tClose = setTimeout(() => {
      if (menu?.how === 'hover') close();
    }, 300);
  }
  function menuEnter() {
    clearTimeout(tClose);
  }

  async function openSub(k: ShortcutKind, focus = false) {
    if (!menu) return;
    clearTimeout(tSub);
    menu = { ...menu, sub: k, q: menu.sub === k ? menu.q : '' };
    await tick();
    const row = menuEl?.querySelector<HTMLElement>(`[data-gsm-kind="${k}"]`);
    if (row && menuEl) {
      subTop = row.offsetTop - 5;
      const r = menuEl.getBoundingClientRect();
      const w2 = k === 'trend' ? 208 : 344;
      subLeft = r.right + 4 + w2 > window.innerWidth - 8;
    }
    if (focus) focusIn(k === 'trend' ? 'n' : 'g', 0);
  }
  function kindEnter(k: ShortcutKind) {
    if (!menu || sub === k) return;
    clearTimeout(tSub);
    if (!sub) void openSub(k);
    else tSub = setTimeout(() => void openSub(k), 150);
  }
  function subEnter() {
    clearTimeout(tSub);
  }

  function choose(kind: ShortcutKind, field: 'col' | 'split', col: string) {
    if (!menu) return;
    const id = geneShortcuts.edit(menu.target, kind, field, col, kind === 'trend');
    if (!id) return;
    if (kind === 'trend') return close(true);
    // Violin / Strip stay open so Group by and Split by can both be set (an added one is the target from now on)
    menu = { ...menu, target: id, how: 'click' };
  }
  function remove() {
    if (!tgt) return;
    geneShortcuts.remove(tgt.id);
    close();
    void tick().then(() => wrap?.querySelector<HTMLElement>('[data-gss-add]')?.focus());
  }

  // keyboard inside the menu: arrows within a level, ArrowRight opens a kind's panel, ArrowLeft goes back, Escape closes
  function rowsOf(level: string): HTMLElement[] {
    return [...(menuEl?.querySelectorAll<HTMLElement>(`[data-gsm-nav="${level}"]`) ?? [])].filter((b) => b.getAttribute('aria-disabled') !== 'true');
  }
  function focusIn(level: string, i: number) {
    const r = rowsOf(level);
    r[Math.max(0, Math.min(i, r.length - 1))]?.focus();
  }
  function menuKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    const level = t.dataset.gsmNav ?? (t.dataset.gsmQ ? t.dataset.gsmQ : '');
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (sub && level !== 'l1') {
        menu = menu && { ...menu, sub: '' };
        void tick().then(() => menuEl?.querySelector<HTMLElement>(`[data-gsm-kind="${sub}"]`)?.focus());
        return;
      }
      return close(true);
    }
    if (t.dataset.gsmQ && (k === 'ArrowLeft' || k === 'ArrowRight')) return;
    const rows = rowsOf(level);
    const i = rows.indexOf(t);
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      const j = i < 0 ? 0 : (i + (k === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[j].focus();
    } else if (k === 'ArrowRight') {
      e.preventDefault();
      const kd = t.dataset.gsmKind as ShortcutKind | undefined;
      if (kd) void openSub(kd, true);
      else if (t.dataset.gsmHid) editHidden(t.dataset.gsmHid);
      else if (level === 'g') focusIn('s', 0);
    } else if (k === 'ArrowLeft') {
      e.preventDefault();
      if (level === 's') focusIn('g', 0);
      else if (level === 'g' || level === 'n') {
        const back = sub;
        menu = menu && { ...menu, sub: '' };
        void tick().then(() => menuEl?.querySelector<HTMLElement>(`[data-gsm-kind="${back}"]`)?.focus());
      }
    }
  }
  function editHidden(id: string) {
    if (!menu) return;
    menu = { ...menu, target: id, sub: '', how: 'click' };
    void tick().then(() => focusIn('l1', 0));
  }

  function docDown(e: PointerEvent) {
    if (menu && wrap && !wrap.contains(e.target as Node)) close();
  }

  // ---------------------------------------------------------------- bodies: open, drag, keyboard reorder
  let drag = $state<{ id: string; x0: number; to: number; on: boolean } | null>(null);
  let swallow = false;
  function bodyDown(e: PointerEvent, sc: Shortcut) {
    if (e.button !== 0) return;
    drag = { id: sc.id, x0: e.clientX, to: -1, on: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  function bodyMove(e: PointerEvent) {
    if (!drag) return;
    if (!drag.on && Math.abs(e.clientX - drag.x0) < 4) return;
    const items = [...(wrap?.querySelectorAll<HTMLElement>('[data-gss-item]') ?? [])];
    let slot = items.length;
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) {
        slot = i;
        break;
      }
    }
    drag = { ...drag, on: true, to: slot };
  }
  function bodyUp() {
    const d = drag;
    drag = null;
    if (!d?.on) return;
    swallow = true;
    setTimeout(() => (swallow = false), 0);
    const to = scDropIndex(list, d.id, d.to);
    if (to != null) geneShortcuts.move(d.id, to);
  }
  const dropAt = $derived.by(() => {
    // a keyboard grab: where it would land
    if (!drag?.on) return geneShortcuts.kbd.slot;
    const i = list.findIndex((x) => x.id === drag!.id);
    return drag.to === i || drag.to === i + 1 ? -1 : drag.to;
  });
  function fire(e: MouseEvent, sc: Shortcut) {
    if (swallow) return;
    geneShortcuts.go(sc, isModClick(e));
  }
  function bodyKey(e: KeyboardEvent, sc: Shortcut) {
    const r = geneShortcuts.reorderKey(sc.id, e);
    if (r) {
      e.preventDefault();
      e.stopPropagation();
      // dropped: focus follows the shortcut to its place
      if (!geneShortcuts.kbd.grab) void tick().then(() => wrap?.querySelector<HTMLElement>(`[data-gss-body="${CSS.escape(sc.id)}"]`)?.focus());
      return;
    }
    // ↓ on a body opens its menu (as on its chevron)
    if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) editKey(e, () => void openMenu({ anchor: sc.id, target: sc.id, sub: '', how: 'click', q: '' }));
  }

  onDestroy(clearT);
</script>

<svelte:document onpointerdown={docDown} />

{#snippet kindIcon(k: ShortcutKind)}<Icon name={ICON[k]} size={14} style="flex:0 0 auto" />{/snippet}
{#snippet check(on: boolean)}<span class="ck">{#if on}<Icon name="check" size={14} />{/if}</span>{/snippet}

<div class="gss" class:dragging={!!drag?.on} bind:this={wrap} role="group" aria-label="Shortcuts">
  {#if lead && gene && shown.some((sc) => !geneShortcuts.missing(sc))}<span class="lead" data-gss-lead="1"><span class:mono={geneLabels.keepMono(gene)} title={geneLabels.tip(gene)}>{geneLabels.short(gene)}</span> by</span>{/if}
  {#each shown as sc, i (sc.id)}
    {@const miss = geneShortcuts.missing(sc)}
    {@const on = geneShortcuts.pressed(sc)}
    {@const open = !!menu && anchor === sc.id}
    <span class="item" class:dim={(drag?.on && drag.id === sc.id) || geneShortcuts.kbd.id === sc.id} class:on={on || open} data-gss-item={sc.id} data-gss-anchor={sc.id}>
      {#if dropAt === i}<span class="drop" aria-hidden="true"></span>{/if}
      <button
        type="button"
        data-sc="btn-ghost"
        class="body"
        class:miss
        class:pressed={on}
        data-gss-body={sc.id}
        data-tip={i === 0 ? 'gene-shortcuts' : undefined}
        aria-disabled={!!miss}
        aria-pressed={on}
        aria-label={scLabel(sc)}
        title={geneShortcuts.title(sc)}
        onclick={(e) => fire(e, sc)}
        onkeydown={(e) => bodyKey(e, sc)}
        onkeyup={(e) => e.key === ' ' && e.preventDefault()}
        onblur={() => geneShortcuts.kbd.blur(sc.id, { count: list.length, label: scLabel(sc) })}
        onpointerdown={(e) => bodyDown(e, sc)}
        onpointermove={bodyMove}
        onpointerup={bodyUp}
        onpointercancel={() => (drag = null)}>{@render kindIcon(sc.kind)}{scShort(sc)}</button
      >
      <span class="hair" aria-hidden="true"></span>
      <button
        type="button"
        data-sc="btn-ghost"
        class="edit"
        class:open
        data-gss-edit={sc.id}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Edit shortcut: {scLabel(sc)}"
        title="Change this shortcut"
        onclick={() => editClick(sc.id)}
        onkeydown={(e) => editKey(e, () => void openMenu({ anchor: sc.id, target: sc.id, sub: '', how: 'click', q: '' }))}
        onpointerenter={() => zoneEnter(sc.id)}
        onpointerleave={zoneLeave}><Icon name="chevron-down" size={14} /></button
      >
      {#if dropAt === list.length && i === shown.length - 1}<span class="drop after" aria-hidden="true"></span>{/if}
    </span>
  {/each}
  {#if hidden.length}
    <button
      type="button"
      data-sc="btn-ghost"
      class="more"
      class:open={anchor === 'more'}
      data-gss-more="1"
      data-gss-anchor="more"
      aria-haspopup="menu"
      aria-expanded={anchor === 'more'}
      aria-label="{hidden.length} more {hidden.length === 1 ? 'shortcut' : 'shortcuts'}"
      title="{hidden.length} more {hidden.length === 1 ? 'shortcut' : 'shortcuts'}"
      onclick={moreClick}
      onkeydown={(e) => editKey(e, () => void openMenu({ anchor: 'more', target: '', sub: '', how: 'click', q: '' }))}>+{hidden.length}</button
    >
  {/if}
  <button
    type="button"
    data-sc="btn-ghost"
    class="add"
    class:open={anchor === 'add'}
    data-gss-add="1"
    data-gss-anchor="add"
    aria-haspopup="menu"
    aria-expanded={anchor === 'add'}
    aria-disabled={full}
    aria-label="Add shortcut"
    title={full ? `${SC_MAX} shortcuts at most` : 'Add a shortcut'}
    onclick={addClick}
    onkeydown={(e) => !full && editKey(e, () => void openMenu({ anchor: 'add', target: '', sub: '', how: 'click', q: '' }))}><Icon name="plus" size={16} /></button
  >
  <span class="live" role="status" aria-live="polite">{geneShortcuts.live}</span>

  {#if menu}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      bind:this={menuEl}
      class="menu"
      class:wide={listMode}
      style="right:{menuRight}px"
      role="menu"
      tabindex="-1"
      aria-label={listMode ? 'More shortcuts' : anchor === 'add' ? 'Add shortcut' : 'Edit shortcut'}
      onpointerenter={menuEnter}
      onpointerleave={zoneLeave}
      onkeydown={menuKey}
    >
      {#if headOn && tgt}<div class="mhead" aria-hidden="true">{scLabel(tgt)}</div>{/if}
      {#if listMode}
        {#each hidden as sc (sc.id)}
          {@const miss = geneShortcuts.missing(sc)}
          {@const on = geneShortcuts.pressed(sc)}
          <div class="hrow">
            <button
              type="button"
              data-sc="row"
              role="menuitem"
              class="mi hbody"
              class:on
              class:dis={!!miss}
              data-gsm-nav="l1"
              data-gsm-hid={sc.id}
              aria-disabled={!!miss}
              title={geneShortcuts.title(sc)}
              onclick={(e) => {
                if (miss) return;
                close();
                geneShortcuts.go(sc, isModClick(e));
              }}>{@render kindIcon(sc.kind)}<span class="ell">{scLabel(sc)}</span></button
            >
            <button type="button" data-sc="btn-ghost" class="hedit" tabindex="-1" aria-label="Edit shortcut: {scLabel(sc)}" title="Change this shortcut" onclick={() => editHidden(sc.id)}
              ><Icon name="chevron-right" size={14} /></button
            >
          </div>
        {/each}
      {:else}
        {#each SC_KINDS as [k, label] (k)}
          <button
            type="button"
            data-sc="row"
            role="menuitem"
            class="mi"
            class:on={sub === k}
            data-gsm-nav="l1"
            data-gsm-kind={k}
            aria-haspopup="menu"
            aria-expanded={sub === k}
            onclick={() => void openSub(k)}
            onpointerenter={() => kindEnter(k)}
            >{@render check(!!tgt && tgt.kind === k)}{@render kindIcon(k)}{label}<Icon name="chevron-right" size={14} style="margin-left:auto;color:var(--sc-faint)" /></button
          >
        {/each}
        {#if tgt && anchor !== 'add'}
          <div class="div" role="separator"></div>
          <button type="button" data-sc="row" role="menuitem" class="mi" data-gsm-nav="l1" onclick={remove}>{@render check(false)}Remove shortcut</button>
        {/if}
      {/if}

      {#if sub === 'violin' || sub === 'strip'}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="sub cat" class:left={subLeft} style="top:{subTop}px" role="menu" tabindex="-1" aria-label={sub === 'strip' ? 'Strip' : 'Violin'} onpointerenter={subEnter}>
          <div class="col" role="group" aria-label="Group by">
            <div class="colhead" aria-hidden="true">Group by</div>
            {#if cats.length > SC_SEARCH}
              <input
                name="gene-shortcuts-search-genes"
                type="search"
                data-sc="field"
                class="field mq"
                data-gsm-q="g"
                value={menu.q}
                oninput={(e) => menu && (menu = { ...menu, q: e.currentTarget.value })}
                placeholder="Search"
                aria-label="Search columns"
                autocomplete="off"
                spellcheck="false"
              />
            {/if}
            {#each cats.filter(match) as c (c)}
              {@const onC = !!cur && cur.col === c}
              <button type="button" data-sc="row" role="menuitemradio" class="mi colrow" class:cur={onC} data-gsm-nav="g" aria-checked={onC} onclick={() => choose(sub as ShortcutKind, 'col', c)}
                >{@render check(onC)}<span class="ell">{c}</span><span class="n">{nValues(s, c) ?? ''}</span></button
              >
            {/each}
          </div>
          <div class="col" role="group" aria-label="Split by">
            <div class="colhead" aria-hidden="true">Split by</div>
            {#each ['', ...cats.filter((c) => c !== gBy)] as c (c)}
              {@const nv = c ? nValues(s, c) : null}
              {@const why = c ? (splitOk ? splitOff(nv) : SPLIT_NEEDS) : ''}
              {@const onC = !!cur && cur.split === c}
              <button
                type="button"
                data-sc="row"
                role="menuitemradio"
                class="mi colrow"
                class:cur={onC}
                class:none={!c}
                class:dis={!!why}
                data-gsm-nav="s"
                aria-checked={onC}
                aria-disabled={!!why}
                title={why || undefined}
                onclick={() => !why && choose(sub as ShortcutKind, 'split', c)}>{@render check(onC)}<span class="ell">{c || 'None'}</span><span class="n">{c ? (nv ?? '') : ''}</span></button
              >
            {/each}
          </div>
        </div>
      {:else if sub === 'trend'}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="sub num" class:left={subLeft} style="top:{subTop}px" role="menu" tabindex="-1" aria-label="Trend" onpointerenter={subEnter}>
          {#if nums.length > SC_SEARCH}
            <input
              name="gene-shortcuts-search-names"
              type="search"
              data-sc="field"
              class="field mq"
              data-gsm-q="n"
              value={menu.q}
              oninput={(e) => menu && (menu = { ...menu, q: e.currentTarget.value })}
              placeholder="Search"
              aria-label="Search columns"
              autocomplete="off"
              spellcheck="false"
            />
          {/if}
          {#each nums.filter(match) as c (c)}
            {@const onC = !!tgt && tgt.kind === 'trend' && tgt.col === c}
            <button type="button" data-sc="row" role="menuitemradio" class="mi colrow" class:cur={onC} data-gsm-nav="n" aria-checked={onC} onclick={() => choose('trend', 'col', c)}
              >{@render check(onC)}<span class="ell">{c}</span></button
            >
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .gss {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 2px;
    user-select: none;
  }
  .lead {
    flex: 0 0 auto;
    margin-right: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
    color: var(--sc-muted);
  }
  .lead .mono {
    font-family: var(--sc-font-mono);
    color: var(--sc-ink-2);
  }
  .gss.dragging {
    cursor: grabbing;
  }
  .item {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    height: var(--sc-h-sm);
    border-radius: var(--sc-r-sm);
  }
  .item.on {
    background: var(--sc-surface-sunk);
  }
  .item.dim {
    opacity: 0.45;
  }
  .body,
  .edit,
  .more,
  .add {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    height: var(--sc-h-sm);
    border: 0;
    background: transparent;
    font-family: inherit;
    cursor: pointer;
  }
  .body {
    gap: var(--sc-s-1);
    padding: 0 6px 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm) 0 0 var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
    touch-action: none;
    color: var(--sc-ink-2);
  }
  .body.pressed {
    color: var(--sc-ink);
  }
  .body.miss {
    color: var(--sc-faint);
    opacity: 0.6;
    cursor: default;
  }
  .dragging .body {
    cursor: grabbing;
  }
  .hair {
    flex: 0 0 auto;
    width: 1px;
    height: 16px;
    background: var(--sc-line-soft);
  }
  .edit {
    width: 18px;
    padding: 0;
    justify-content: center;
    border-radius: 0 var(--sc-r-sm) var(--sc-r-sm) 0;
    color: var(--sc-faint);
  }
  .edit.open {
    background: var(--sc-surface-sunk);
    color: var(--sc-ink);
  }
  .more {
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .add {
    width: var(--sc-h-sm);
    padding: 0;
    justify-content: center;
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink-2);
  }
  .more.open,
  .add.open {
    background: var(--sc-surface-sunk);
  }
  .add[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .drop {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: -2px;
    width: 2px;
    border-radius: 1px;
    background: var(--sc-accent);
    pointer-events: none;
  }
  .drop.after {
    left: auto;
    right: -2px;
  }
  .live {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .menu,
  .sub {
    position: absolute;
    box-sizing: border-box;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .menu {
    z-index: 41;
    top: calc(100% + var(--sc-s-1));
    width: 184px;
    display: flex;
    flex-direction: column;
  }
  .menu.wide {
    width: 248px;
  }
  .sub {
    z-index: 42;
    left: calc(100% + var(--sc-s-1));
  }
  .sub.left {
    left: auto;
    right: calc(100% + var(--sc-s-1));
  }
  .sub.cat {
    width: 344px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sc-s-1);
  }
  .sub.num {
    width: 208px;
    display: flex;
    flex-direction: column;
  }
  .col {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .colhead,
  .mhead {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .mhead {
    box-sizing: border-box;
    height: 28px;
    display: flex;
    align-items: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mi {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .mi.on {
    background: var(--sc-surface-sunk);
  }
  .mi.dis {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .colrow {
    gap: 6px;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .colrow.none {
    font-family: inherit;
  }
  .colrow.cur {
    font-weight: var(--sc-fw-medium);
  }
  .ell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .n {
    margin-left: auto;
    padding-left: var(--sc-s-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-faint);
  }
  .ck {
    flex: 0 0 auto;
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-ink);
  }
  .div {
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .hrow {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .hbody {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .hbody.on {
    color: var(--sc-ink);
  }
  .hbody.dis {
    cursor: default;
  }
  .hedit {
    flex: 0 0 auto;
    width: 24px;
    height: var(--sc-h-row);
    padding: 0;
    border: 0;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-faint);
    cursor: pointer;
  }
  .mq {
    height: var(--sc-h-sm);
    margin-bottom: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
  }
</style>
