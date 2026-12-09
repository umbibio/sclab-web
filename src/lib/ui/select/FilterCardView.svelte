<!-- A filter card of the Select tab (LayoutB.dc.html sxVals cards): a header button (chevron, type icon, column name,
     summary: the ticked values or the range, "All values" while inactive) that folds the body, and × Remove filter.
     Categories and booleans: "2 of 12 ticked" / "Tick values to keep" with All and None, then a checklist with counts
     (max 176 px, scrolls). Numbers: a two-handle slider (drag, or arrow keys 1% of the range), min and max fields,
     "keeps 2,340" ("All values" until moved). A column a step removed: "Column removed · filter dropped" (warning
     look, not counted). -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { cardActive, cardBounds, fmtNum, spanText, tickedOf, type FilterCard } from '../../plot/select';
  import { fmtInt } from '../../state/clock.svelte';
  import { selection } from '../../state/selection.svelte';
  import Icon from '../Icon.svelte';

  let { card, disabled = false }: { card: FilterCard; disabled?: boolean } = $props();

  const name = $derived(card.column);
  const data = $derived(selection.dataOf(name));
  const failed = $derived(selection.failedOf(name));
  const gone = $derived(selection.gone(name));
  const range = $derived(data?.kind === 'numeric' ? data.range : null);
  const dp = $derived(selection.dpOf(name, range));
  const active = $derived(!gone && cardActive(card, data));
  const cats = $derived(data?.kind === 'categorical' ? data.categories : []);
  const counts = $derived(data?.kind === 'categorical' ? data.counts : []);
  const ticked = $derived(card.t !== 'num' ? tickedOf(card, data) : []);
  const on = $derived(new Set(ticked));
  const b = $derived(card.t === 'num' && range ? cardBounds(card, range) : null);
  /** cells in the number card's range (all cells: the card alone) */
  const keeps = $derived.by(() => {
    if (!b || !active || data?.kind !== 'numeric') return null;
    let n = 0;
    const v = data.values;
    for (let i = 0; i < v.length; i++) if (v[i] >= b.lo && v[i] <= b.hi) n++;
    return n;
  });
  const summary = $derived.by(() => {
    if (gone) return '';
    if (!active) return data ? 'All values' : '';
    if (card.t === 'num') return b ? spanText(b.lo, b.hi, dp) : '';
    if (ticked.length === 1) return ticked[0];
    const ints = ticked.every((v) => /^\d+$/.test(v));
    if (ints && ticked.length >= 3 && ticked.every((v, i) => i === 0 || Number(v) === Number(ticked[i - 1]) + 1)) return `${ticked[0]}–${ticked[ticked.length - 1]}`;
    return ticked.length <= 3 ? ticked.join(', ') : fmtCount(ticked.length, 'value');
  });
  const icon = $derived(card.t === 'num' ? 'hash' : card.t === 'bool' ? 'toggle-left' : 'tags');
  const pct = (x: number) => (range ? ((x - range[0]) / (range[1] - range[0] || 1)) * 100 : 0);
  const step = $derived(10 ** -dp);
  const fieldText = (x: number) => String(+x.toFixed(dp));

  let track = $state<HTMLDivElement>();

  function thumbDown(e: PointerEvent, which: 'lo' | 'hi') {
    if (disabled || e.button !== 0 || !range || !track) return;
    e.preventDefault();
    const r = track.getBoundingClientRect();
    const [a, z] = range;
    const move = (ev: PointerEvent) => selection.setBound(name, which, a + Math.min(1, Math.max(0, (ev.clientX - r.left) / (r.width || 1))) * (z - a));
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }
  function thumbKey(e: KeyboardEvent, which: 'lo' | 'hi') {
    if (disabled || !range || !b) return;
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const span = range[1] - range[0];
    // at least one step of the shown decimals, so a key always moves it
    const d = Math.max(span / 100, step);
    selection.setBound(name, which, (which === 'lo' ? b.lo : b.hi) + dir * d);
  }
  function field(e: Event, which: 'lo' | 'hi') {
    selection.setBound(name, which, Number((e.currentTarget as HTMLInputElement).value));
  }
</script>

<div class="card" class:gone role="group" aria-label={name}>
  <div class="top">
    <button type="button" data-sc="btn-ghost" class="toggle" aria-expanded={card.open} aria-label="{name}, {card.open ? 'collapse' : 'expand'}" onclick={() => selection.toggleOpen(name)} {disabled}>
      <span class="chev" class:open={card.open} class:hide={gone}><Icon name="chevron-right" size={14} /></span>
      <Icon name={icon} size={14} style="color:var(--sc-muted)" />
      <span class="name">{name}</span>
      <span class="sum">{summary}</span>
    </button>
    <button type="button" data-sc="btn-icon" class="x" aria-label="Remove filter {name}" title="Remove filter" onclick={() => selection.removeFilter(name)} {disabled}>
      <Icon name="x" size={14} />
    </button>
  </div>
  {#if gone}
    <div class="warn" role="status"><Icon name="triangle-alert" size={14} style="color:var(--sc-warn)" /><span>Column removed · filter dropped</span></div>
  {:else if card.open}
    {#if failed}
      <div class="note err">{failed}</div>
    {:else if !data}
      <div class="note">Loading values</div>
    {:else if card.t !== 'num'}
      <div class="list">
        <div class="allrow">
          <span class="alltext">{active ? `${ticked.length} of ${cats.length} ticked` : 'Tick values to keep'}</span>
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => selection.setAll(name, true)} {disabled}>All</button>
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => selection.setAll(name, false)} {disabled}>None</button>
        </div>
        <div class="vals" role="group" aria-label="{name} values">
          {#each cats as v, k (v)}
            <label class="val">
              <input name="select-value-{name}" type="checkbox" checked={on.has(v)} onchange={() => selection.toggleValue(name, v)} {disabled} />
              <span class="vname" title={v}>{v}</span>
              <span class="count">{fmtInt(counts[k] ?? 0)}</span>
            </label>
          {/each}
        </div>
      </div>
    {:else if range && b}
      <div class="num">
        <div class="track" bind:this={track}>
          <span class="rail" aria-hidden="true"></span>
          <span class="fill" aria-hidden="true" style="left:{pct(b.lo).toFixed(2)}%;width:{Math.max(0, pct(b.hi) - pct(b.lo)).toFixed(2)}%"></span>
          <span
            class="thumb"
            role="slider"
            tabindex={disabled ? -1 : 0}
            aria-label="Minimum {name}"
            aria-valuemin={range[0]}
            aria-valuemax={range[1]}
            aria-valuenow={b.lo}
            aria-valuetext={fmtNum(b.lo, dp)}
            aria-disabled={disabled}
            style="left:{pct(b.lo).toFixed(2)}%"
            onpointerdown={(e) => thumbDown(e, 'lo')}
            onkeydown={(e) => thumbKey(e, 'lo')}
          ></span>
          <span
            class="thumb"
            role="slider"
            tabindex={disabled ? -1 : 0}
            aria-label="Maximum {name}"
            aria-valuemin={range[0]}
            aria-valuemax={range[1]}
            aria-valuenow={b.hi}
            aria-valuetext={fmtNum(b.hi, dp)}
            aria-disabled={disabled}
            style="left:{pct(b.hi).toFixed(2)}%"
            onpointerdown={(e) => thumbDown(e, 'hi')}
            onkeydown={(e) => thumbKey(e, 'hi')}
          ></span>
        </div>
        <div class="fields">
          <input name="select-min-{name}" class="nf" data-sc="field" type="number" {step} value={fieldText(b.lo)} aria-label="Minimum {name}" onchange={(e) => field(e, 'lo')} {disabled} />
          <span class="to">to</span>
          <input name="select-max-{name}" class="nf" data-sc="field" type="number" {step} value={fieldText(b.hi)} aria-label="Maximum {name}" onchange={(e) => field(e, 'hi')} {disabled} />
        </div>
        <span class="keeps">{keeps != null ? `keeps ${fmtInt(keeps)}` : 'All values'}</span>
      </div>
    {:else}
      <div class="note">No values</div>
    {/if}
  {/if}
</div>

<style>
  .card {
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-insp-data-bg, transparent);
    overflow: hidden;
  }
  .card.gone {
    border-color: var(--sc-warn-line);
    background: var(--sc-warn-soft);
  }
  .top {
    display: flex;
    align-items: center;
    min-height: var(--sc-h-md);
  }
  .toggle {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-1) 0 var(--sc-s-2);
    border: 0;
    border-radius: 0;
    background: transparent;
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
    text-align: left;
  }
  .chev {
    display: inline-flex;
    flex: 0 0 auto;
    color: var(--sc-muted);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .chev.hide {
    visibility: hidden;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .sum {
    flex: 0 1 auto;
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .x {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    margin-right: 2px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .warn {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: 0 var(--sc-s-3) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .note {
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .note.err {
    color: var(--sc-danger-ink);
  }
  .list {
    border-top: 1px solid var(--sc-line-soft);
  }
  .allrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: var(--sc-h-md);
    padding: 0 var(--sc-s-2) 0 var(--sc-s-3);
  }
  .alltext {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .allrow .btn {
    font-size: var(--sc-fs-sm);
  }
  .vals {
    display: flex;
    flex-direction: column;
    max-height: 176px;
    overflow: auto;
    padding: 0 var(--sc-s-3) var(--sc-s-2);
  }
  .val {
    display: flex;
    gap: var(--sc-s-2);
    align-items: center;
    min-height: 28px;
    cursor: pointer;
  }
  .val input {
    margin: 0;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  .vname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .count {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .num {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .track {
    position: relative;
    height: 20px;
    margin: 0 var(--sc-s-2);
    touch-action: none;
  }
  .rail,
  .fill {
    position: absolute;
    top: 8px;
    height: 4px;
    border-radius: 2px;
  }
  .rail {
    left: 0;
    right: 0;
    background: var(--sc-gray-5);
  }
  .fill {
    background: var(--sc-ink);
  }
  .thumb {
    position: absolute;
    top: 2px;
    width: 16px;
    height: 16px;
    margin-left: -8px;
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--sc-surface);
    border: 2px solid var(--sc-ink);
    cursor: grab;
    touch-action: none;
  }
  .thumb[aria-disabled='true'] {
    cursor: default;
    border-color: var(--sc-faint);
  }
  .fields {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .nf {
    box-sizing: border-box;
    flex: 1 1 0;
    min-width: 0;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-field);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-variant-numeric: tabular-nums;
  }
  .to {
    color: var(--sc-muted);
  }
  .keeps {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
