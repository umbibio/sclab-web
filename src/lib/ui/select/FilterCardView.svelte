<!-- A filter card of the Select tab (LayoutB.dc.html sxVals cards): a header button (chevron, type icon, column name,
     summary: the ticked values or the range, "All values" while inactive) that folds the body, and × Remove filter.
     Categories and booleans: "2 of 12 ticked" / "Tick values to keep" with All and None, then a checklist with counts
     (max 176 px, scrolls). Numbers: a two-handle slider (drag, or arrow keys 1% of the range), min and max fields,
     "keeps 2,340" ("All values" until moved). A column a step removed: "Column removed · filter dropped" (warning
     look, not counted). -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { columnLabel, embeddingGone, parseEmbedColumn, rangeValue } from '../../plot/embedRange';
  import { fieldErrors } from '../../state/fieldErrors.svelte';
  import { cardActive, cardBounds, spanText, tickedOf, type FilterCard } from '../../plot/select';
  import { fmtInt } from '../../state/clock.svelte';
  import { selection } from '../../state/selection.svelte';
  import RangeTrack from '../common/RangeTrack.svelte';
  import Icon from '../Icon.svelte';

  let { card, disabled = false }: { card: FilterCard; disabled?: boolean } = $props();

  const name = $derived(card.column);
  /** an embedding coordinate: "UMAP 1" (the key shows in the tooltip only) */
  const embed = $derived(parseEmbedColumn(name));
  const label = $derived(columnLabel(name));
  const data = $derived(selection.dataOf(name));
  const failed = $derived(selection.failedOf(name));
  const gone = $derived(selection.gone(name) && !embed);
  /** an embedding that is not there now: the card is dimmed and kept */
  const embedGone = $derived(!!embed && selection.gone(name));
  const range = $derived(data?.kind === 'numeric' ? data.range : null);
  const dp = $derived(selection.dpOf(name, range));
  const active = $derived(!gone && !embedGone && cardActive(card, data));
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
    if (gone || embedGone) return '';
    if (!active) return data ? 'All values' : '';
    if (card.t === 'num') return b ? (embed ? rangeValue(range && b.lo > range[0] ? b.lo : null, range && b.hi < range[1] ? b.hi : null, dp) : spanText(b.lo, b.hi, dp)) : '';
    if (ticked.length === 1) return ticked[0];
    const ints = ticked.every((v) => /^\d+$/.test(v));
    if (ints && ticked.length >= 3 && ticked.every((v, i) => i === 0 || Number(v) === Number(ticked[i - 1]) + 1)) return `${ticked[0]}–${ticked[ticked.length - 1]}`;
    return ticked.length <= 3 ? ticked.join(', ') : fmtCount(ticked.length, 'value');
  });
  const icon = $derived(card.t === 'num' ? 'hash' : card.t === 'bool' ? 'toggle-left' : 'tags');
  const step = $derived(10 ** -dp);
  const fieldText = (x: number) => String(+x.toFixed(dp));

  /** an embedding's typed value outside its axis: "UMAP 1 runs from −8.2 to 12.4" (not applied) */
  const bad = $derived(fieldErrors.get(`select:${name}`));
  function field(e: Event, which: 'lo' | 'hi') {
    selection.typeBound(name, which, Number((e.currentTarget as HTMLInputElement).value));
  }
  // a bound moved some other way (the slider, Reset) clears the error
  $effect(() => {
    void [card.t === 'num' ? card.lo : 0, card.t === 'num' ? card.hi : 0];
    fieldErrors.set(`select:${name}`, '');
  });
</script>

<div class="card" class:gone class:ghost={embedGone} role="group" aria-label={label} title={embed ? name : undefined}>
  <div class="top">
    <button type="button" data-sc="btn-ghost" class="toggle" aria-expanded={card.open} aria-label="{label}, {card.open ? 'collapse' : 'expand'}" onclick={() => selection.toggleOpen(name)} {disabled}>
      <span class="chev" class:open={card.open} class:hide={gone}><Icon name="chevron-right" size={14} /></span>
      <Icon name={icon} size={14} style="color:var(--sc-muted)" />
      <span class="name">{label}</span>
      <span class="sum">{summary}</span>
    </button>
    <button type="button" data-sc="btn-icon" class="x" aria-label="Remove filter {label}" title="Remove filter" onclick={() => selection.removeFilter(name)} {disabled}>
      <Icon name="x" size={14} />
    </button>
  </div>
  {#if gone}
    <div class="warn" role="status"><Icon name="triangle-alert" size={14} style="color:var(--sc-warn)" /><span>Column removed · filter dropped</span></div>
  {:else if embedGone && embed}
    <div class="note" role="status">{embeddingGone(embed.key)}</div>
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
        <RangeTrack {range} lo={b.lo} hi={b.hi} {dp} name={label} {disabled} onset={(which, v) => selection.setBound(name, which, v)} />
        <div class="fields">
          <input name="select-min-{name}" class="nf" data-sc="field" type="number" {step} value={fieldText(b.lo)} aria-label="Minimum {label}" aria-invalid={bad ? true : undefined} onchange={(e) => field(e, 'lo')} {disabled} />
          <span class="to">to</span>
          <input name="select-max-{name}" class="nf" data-sc="field" type="number" {step} value={fieldText(b.hi)} aria-label="Maximum {label}" aria-invalid={bad ? true : undefined} onchange={(e) => field(e, 'hi')} {disabled} />
        </div>
        {#if bad}<span class="errtext" role="alert">{bad}</span>{/if}
        <div class="foot">
          <span class="keeps">{keeps != null ? `keeps ${fmtInt(keeps)}` : 'All values'}</span>
          {#if selection.edited(card)}
            <button type="button" class="reset" data-sc="btn-ghost" title="Back to the drawn range" {disabled} onclick={() => selection.resetBound(name)}>Reset</button>
          {/if}
        </div>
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
    scrollbar-gutter: stable;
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
  .foot {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .reset {
    flex: 0 0 auto;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .reset:hover:not(:disabled) {
    color: var(--sc-ink);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .reset:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .errtext {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
  }
  .nf[aria-invalid='true'] {
    border-color: var(--sc-danger);
  }
  .card.ghost {
    opacity: 0.6;
  }
</style>
