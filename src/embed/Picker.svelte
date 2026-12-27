<script lang="ts" module>
  /** A picker's rows: a group heading, a one-line note, or an option. Everything is rendered as text. */
  export type Row =
    | { kind: 'head'; text: string }
    | { kind: 'note'; text: string }
    | { kind: 'opt'; value: string; label: string; sub?: string; mono?: boolean; on?: boolean; off?: boolean; title?: string; pair?: boolean };
</script>

<script lang="ts">
  // A field's list (SPEC.md §2.3, §2.10): a listbox with an optional search field. ↓ ↑ move, Home End go to the ends,
  // Enter picks, Esc and Tab close (the caller gives the focus back), a letter jumps in a list without search.
  // Below the field, or from the top of the frame with under 150 px below it; a sheet from the bottom on phones.
  import { onMount, tick } from 'svelte';
  import { EMBED_TEXT as T } from './text';

  let {
    label,
    rows,
    search = null,
    query = $bindable(''),
    anchor,
    sheet = false,
    multi = false,
    onpick,
    onclose,
  }: {
    label: string;
    rows: Row[];
    /** the search field's placeholder; null: no search */
    search?: string | null;
    query?: string;
    /** the field's box (frame px) */
    anchor: { left: number; top: number; bottom: number; width: number; frameH: number; bottomBar: number };
    sheet?: boolean;
    multi?: boolean;
    onpick: (value: string) => void;
    onclose: (how: 'esc' | 'tab' | 'outside') => void;
  } = $props();

  let box: HTMLDivElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();
  // the list takes a scrollbar gutter only when it scrolls (else the highlight is short of the right edge)
  let scrolls = $state(false);
  $effect(() => {
    void rows;
    void query;
    const el = list;
    if (!el) return;
    const check = () => (scrolls = el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  });
  let active = $state(-1);
  const opts = $derived(rows.map((r, i) => (r.kind === 'opt' && !r.off ? i : -1)).filter((i) => i >= 0));
  const id = `pk${Math.random().toString(36).slice(2, 8)}`;

  const PICKER_MIN_BELOW = 150;
  const fromTop = $derived(!sheet && anchor.frameH - anchor.bottomBar - anchor.bottom < PICKER_MIN_BELOW);

  function focusRow(i: number) {
    active = i;
    tick().then(() => box?.querySelector<HTMLElement>(`[data-row="${i}"]`)?.focus());
  }

  onMount(() => {
    // the focus moves in: the search field, else the current value (on phones the search field waits for a tap)
    if (search !== null && !sheet) input?.focus();
    else {
      const cur = rows.findIndex((r) => r.kind === 'opt' && r.on && !r.off);
      focusRow(cur >= 0 ? cur : (opts[0] ?? -1));
    }
    const down = (e: PointerEvent) => {
      if (box && !box.contains(e.target as Node)) onclose('outside');
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  });

  function move(d: 1 | -1 | 'home' | 'end') {
    if (!opts.length) return;
    const k = opts.indexOf(active);
    if (d === 'home') return focusRow(opts[0]);
    if (d === 'end') return focusRow(opts[opts.length - 1]);
    if (k < 0) return focusRow(d === 1 ? opts[0] : opts[opts.length - 1]);
    if (d === -1 && k === 0 && input) {
      active = -1;
      input.focus();
      return;
    }
    focusRow(opts[Math.max(0, Math.min(opts.length - 1, k + d))]);
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose('esc');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onclose('tab');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Home' && e.target !== input) {
      e.preventDefault();
      move('home');
    } else if (e.key === 'End' && e.target !== input) {
      e.preventDefault();
      move('end');
    } else if (e.key === 'Enter') {
      const i = e.target === input ? (opts[0] ?? -1) : active;
      const r = rows[i];
      if (r && r.kind === 'opt' && !r.off) {
        e.preventDefault();
        onpick(r.value);
      }
    } else if (search === null && e.key.length === 1 && /\S/.test(e.key)) {
      // a letter: the next row that starts with it
      const k = e.key.toLowerCase();
      const start = Math.max(0, opts.indexOf(active) + 1);
      const order = [...opts.slice(start), ...opts.slice(0, start)];
      const hit = order.find((i) => {
        const r = rows[i];
        return r.kind === 'opt' && r.label.toLowerCase().startsWith(k);
      });
      if (hit !== undefined) focusRow(hit);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="pk"
  class:sheet
  class:top={fromTop}
  bind:this={box}
  role="dialog"
  aria-label={label}
  tabindex="-1"
  onkeydown={keydown}
  style:left={sheet ? null : `${Math.max(4, anchor.left)}px`}
  style:top={sheet ? null : fromTop ? '4px' : `${anchor.bottom + 4}px`}
  style:max-height={sheet ? null : fromTop ? `${anchor.frameH - anchor.bottomBar - 8}px` : `${anchor.frameH - anchor.bottomBar - anchor.bottom - 8}px`}
>
  {#if search !== null}
    <input bind:this={input} bind:value={query} id={`${id}-q`} name="q" type="search" placeholder={search} aria-label={search} aria-controls={id} autocomplete="off" spellcheck="false" />
  {/if}
  <div class="rows" class:scrolls bind:this={list} role="listbox" id={id} aria-label={label} aria-multiselectable={multi || undefined}>
    {#each rows as r, i (i)}
      {#if r.kind === 'head'}
        <div class="head" role="presentation">{r.text}</div>
      {:else if r.kind === 'note'}
        <div class="note" role="presentation">{r.text}</div>
      {:else}
        <div
          class="opt"
          class:pair={r.pair}
          class:on={r.on}
          class:off={r.off}
          role="option"
          tabindex="-1"
          data-row={i}
          aria-selected={!!r.on}
          aria-disabled={r.off || undefined}
          title={r.title ?? (r.sub ? `${r.label} · ${r.sub}` : r.label)}
          onclick={() => !r.off && onpick(r.value)}
          onkeydown={() => {}}
          onfocus={() => (active = i)}
        >
          <span class="lab" class:mono={r.mono}>{r.label}</span>
          {#if r.sub}<span class="sub">{r.sub}</span>{/if}
        </div>
      {/if}
    {/each}
    {#if search !== null && query && !rows.some((r) => r.kind === 'opt' || r.kind === 'note')}
      <div class="note" role="presentation">{T.noMatch}</div>
    {/if}
  </div>
</div>

<style>
  .pk {
    position: absolute;
    z-index: 5;
    display: flex;
    flex-direction: column;
    min-width: 160px;
    max-width: min(260px, calc(100% - 8px));
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .pk.sheet {
    left: 0;
    right: 0;
    top: auto;
    bottom: 24px;
    max-width: none;
    max-height: calc(100% - 68px);
    padding: var(--sc-s-1-5);
    border-width: 1px 0 0;
    border-radius: 10px 10px 0 0;
    box-shadow: 0 -8px 24px rgba(27, 30, 35, 0.16);
  }
  input {
    flex: none;
    width: 100%;
    height: 26px;
    margin-bottom: var(--sc-s-1);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
  }
  /* no native clear button: Esc and the field's own text do that */
  input::-webkit-search-cancel-button {
    appearance: none;
  }
  .sheet input {
    height: 36px;
  }
  .rows {
    min-height: 0;
    overflow: hidden;
  }
  .rows.scrolls {
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .head {
    padding: var(--sc-s-1) var(--sc-s-2) var(--sc-s-half);
    color: var(--sc-faint);
    font-size: 11px;
    font-weight: var(--sc-fw-medium);
  }
  .note {
    padding: var(--sc-s-1) var(--sc-s-2);
    color: var(--sc-muted);
  }
  .opt {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    min-height: 26px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink);
    white-space: nowrap;
    cursor: pointer;
  }
  .sheet .opt {
    min-height: 36px;
    align-items: center;
  }
  .opt:hover,
  .opt:focus-visible {
    background: var(--sc-surface-sunk);
  }
  .opt:focus-visible {
    outline-offset: -2px;
  }
  .opt.on {
    background: var(--sc-accent-soft);
    font-weight: var(--sc-fw-medium);
  }
  .opt.off {
    color: var(--sc-faint);
    cursor: default;
  }
  .lab {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--sc-muted);
    font-family: var(--sc-font-mono);
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: 11px;
  }
  /* Options: the field's label muted on the left, its value on the right */
  .pair .lab {
    flex: 1 1 auto;
    color: var(--sc-muted);
  }
  .pair .sub {
    flex: none;
    color: var(--sc-ink);
    font-family: inherit;
    font-weight: var(--sc-fw-medium);
  }
</style>
