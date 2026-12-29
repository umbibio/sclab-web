<!-- A Keep / Drop slot's filters, editable (sclab dev75 panel_state `columns`; designer's spec 2026-12-16): a block per
     filtered column, stacked; with 2 or more, the muted "All filters must match" above them. Each block: the column in
     monospace and the test muted ("is one of", "is not", "between", "at least", "at most"), then the Select tab's
     controls: chips of its values (a bool column: True | False), the range slider with two number fields (between) or one
     handle and one field (at least, at most); the column's precision, tabular figures. A column of more than 100 values:
     its value read-only ("s1, s2, s3 +12", the full list in the tooltip) and "Too many values to edit here". "is NA" and
     "is not NA" have nothing to edit; an "is one of" that selects the missing values too says "or NA" after its control,
     and an edit keeps that. An edit goes
     to the step's values as the whole `filters` (steps.setValue: panel_state after 200 ms, which keeps it and counts
     again); Reset (when a value differs from the workflow's) sends `unset: ["filters"]`. -->
<script lang="ts">
  import type { KeepDropColumn, PanelState } from '../../backend';
  import { columnLabel, needsEmbedding, parseEmbedColumn, rangeValue, spanDp } from '../../plot/embedRange';
  import { fieldErrors } from '../../state/fieldErrors.svelte';
  import { numDp } from '../../plot/select';
  import { dataset } from '../../state/dataset.svelte';
  import { columnValue, controlOf, editedFilters, kdEdited, KD, optionText, readOnlyValue, typedError } from '../../state/keepDrop';
  import { steps } from '../../state/steps.svelte';
  import RangeTrack from '../common/RangeTrack.svelte';

  let { name, panel, disabled = false, onedit }: { name: string; panel: PanelState; disabled?: boolean; onedit?: () => void } = $props();

  const cols = $derived(panel.columns ?? []);
  const filters = $derived(steps.values[name]?.filters);
  // the values when the panel first loaded: Reset's reference for a column the workflow has no value for
  let first = $state<{ key: string; vals: Record<string, unknown> }>({ key: '', vals: {} });
  $effect(() => {
    if (first.key !== name && cols.length) first = { key: name, vals: Object.fromEntries(cols.map((c) => [c.column, c.value])) };
  });
  const edited = $derived(kdEdited(cols, filters, first.key === name ? first.vals : {}));
  const obs = $derived(dataset.summary?.obs ?? []);

  function set(c: KeepDropColumn, value: unknown) {
    steps.setValue(name, 'filters', editedFilters(cols, filters, c.column, value));
    onedit?.();
  }
  function reset() {
    for (const c of cols) fieldErrors.set(errKey(c), '');
    steps.unsetValue(name, 'filters');
    onedit?.();
  }
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  function toggle(c: KeepDropColumn, v: unknown, on: boolean) {
    const cur = (columnValue(c, filters) as unknown[] | null) ?? [];
    const rest = cur.filter((x) => !same(x, v));
    // in the options' order
    set(c, on ? (c.options ?? []).filter((o) => same(o, v) || rest.some((x) => same(x, o))) : rest);
  }
  const dpOf = (c: KeepDropColumn) => (parseEmbedColumn(c.column) ? spanDp((c.max ?? 0) - (c.min ?? 0)) : numDp([c.min ?? 0, c.max ?? 0], obs.find((o) => o.name === c.column)?.dtype ?? ''));
  const round = (x: number, dp: number) => +x.toFixed(dp);
  /** an embedding coordinate typed outside its axis: its field error ("UMAP 1 runs from −8.2 to 12.4"), nothing sent */
  const errKey = (c: KeepDropColumn) => `kd:${name}:${c.column}`;
  const bad = $derived(Object.fromEntries(cols.map((c) => [c.column, fieldErrors.get(errKey(c))])));
  function bound(c: KeepDropColumn, which: 'lo' | 'hi', x: number) {
    if (!Number.isFinite(x)) return;
    const err = typedError(c, x);
    fieldErrors.set(errKey(c), err);
    if (err) return;
    const dp = dpOf(c);
    const v = round(Math.min(c.max!, Math.max(c.min!, x)), dp);
    if (c.op !== 'between') return set(c, v);
    const cur = columnValue(c, filters);
    const [lo, hi] = Array.isArray(cur) && cur.length === 2 ? (cur as number[]) : [c.min!, c.max!];
    set(c, which === 'lo' ? [Math.min(v, hi), hi] : [lo, Math.max(v, lo)]);
  }
  const num = (x: unknown, fallback: number) => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
  const fieldText = (x: number, dp: number) => String(round(x, dp));
  /** an embedding's value read-only while the embedding is missing: "2.1–5.4", "≥ 2.1", "≤ 3.2" */
  function embedValue(c: KeepDropColumn, v: unknown): string {
    if (c.op === 'between' && Array.isArray(v) && v.length === 2) return rangeValue(Number(v[0]), Number(v[1]), 1);
    return c.op === 'ge' ? rangeValue(Number(v), null, 1) : c.op === 'le' ? rangeValue(null, Number(v), 1) : '';
  }
</script>

{#snippet resetBtn()}
  <button type="button" class="reset" data-sc="btn-ghost" title={KD.resetTip} {disabled} onclick={reset}>{KD.reset}</button>
{/snippet}

<div class="kdf">
  {#if cols.length > 1}
    <div class="lrow">
      <span class="cap">{KD.allMatch}</span>
      {#if edited}{@render resetBtn()}{/if}
    </div>
  {/if}
  {#each cols as c, i (c.column)}
    {@const kind = controlOf(c)}
    {@const v = columnValue(c, filters)}
    {@const dp = dpOf(c)}
    {@const emb = parseEmbedColumn(c.column)}
    {@const label = emb ? columnLabel(c.column) : c.column}
    <div class="blk" role="group" aria-label="{label} {KD.ops[c.op]}">
      <div class="lrow">
        <span class="col mono" title={emb ? c.column : undefined}>{label}</span>
        <span class="op">{KD.ops[c.op]}</span>
        {#if cols.length === 1 && i === 0 && edited}{@render resetBtn()}{/if}
      </div>
      {#if kind === 'none'}
        <!-- the test says it all -->
      {:else if kind === 'chips'}
        <div class="chips" role="group" aria-label="{c.column} values">
          {#each c.options ?? [] as o, k (k)}
            {@const on = Array.isArray(v) && v.some((x) => same(x, o))}
            <label data-sc="chip" class="chip" class:on class:off={disabled}>
              <input type="checkbox" name="kd-{name}-{c.column}" value={optionText(o)} checked={on} {disabled} onchange={(e) => toggle(c, o, e.currentTarget.checked)} />
              {optionText(o)}
            </label>
          {/each}
        </div>
      {:else if kind === 'bool'}
        <div class="seg" role="radiogroup" aria-label={c.column}>
          {#each [true, false] as b, k (k)}
            {@const on = Array.isArray(v) && v.length === 1 && v[0] === b}
            <button type="button" data-sc="seg" role="radio" aria-checked={on} class:on {disabled} onclick={() => !on && set(c, [b])}>{KD.bools[k]}</button>
          {/each}
        </div>
      {:else if emb && kind === 'readonly'}
        <!-- the embedding is not there: its values read-only, and what to do -->
        <p class="ro mono">{embedValue(c, v)}</p>
        <p class="cap note">{needsEmbedding(emb.key)}</p>
      {:else if kind === 'range'}
        {@const lo = num(Array.isArray(v) ? v[0] : null, c.min!)}
        {@const hi = num(Array.isArray(v) ? v[1] : null, c.max!)}
        <RangeTrack range={[c.min!, c.max!]} {lo} {hi} {dp} name={label} {disabled} onset={(w, x) => bound(c, w, x)} />
        <div class="fields">
          <input name="kd-{name}-{c.column}-min" class="nf" data-sc="field" type="number" step={10 ** -dp} value={fieldText(lo, dp)} aria-label="Minimum {label}" aria-invalid={bad[c.column] ? true : undefined} {disabled} onchange={(e) => bound(c, 'lo', Number(e.currentTarget.value))} />
          <span class="to">to</span>
          <input name="kd-{name}-{c.column}-max" class="nf" data-sc="field" type="number" step={10 ** -dp} value={fieldText(hi, dp)} aria-label="Maximum {label}" aria-invalid={bad[c.column] ? true : undefined} {disabled} onchange={(e) => bound(c, 'hi', Number(e.currentTarget.value))} />
        </div>
        {#if bad[c.column]}<span class="errtext" role="alert">{bad[c.column]}</span>{/if}
      {:else if kind === 'bound'}
        {@const x = num(v, c.op === 'ge' ? c.min! : c.max!)}
        <RangeTrack range={[c.min!, c.max!]} lo={c.op === 'ge' ? x : null} hi={c.op === 'le' ? x : null} {dp} name={label} {disabled} onset={(w, y) => bound(c, w, y)} />
        <div class="fields">
          <input
            name="kd-{name}-{c.column}-{c.op}"
            class="nf"
            data-sc="field"
            type="number"
            step={10 ** -dp}
            value={fieldText(x, dp)}
            aria-label="{label} {KD.ops[c.op]}"
            aria-invalid={bad[c.column] ? true : undefined}
            {disabled}
            onchange={(e) => bound(c, c.op === 'ge' ? 'lo' : 'hi', Number(e.currentTarget.value))}
          />
        </div>
        {#if bad[c.column]}<span class="errtext" role="alert">{bad[c.column]}</span>{/if}
      {:else}
        {@const ro = readOnlyValue(v)}
        <p class="ro" title={ro.full}>{ro.text}{#if ro.more} <span class="more">{ro.more}</span>{/if}</p>
        {#if Array.isArray(c.options) === false && (c.op === 'isin' || c.op === 'not_in') && obs.some((o) => o.name === c.column)}
          <p class="cap note">{KD.tooMany}</p>
        {/if}
      {/if}
      {#if c.na}<p class="cap note">{KD.orNa}</p>{/if}
    </div>
  {/each}
</div>

<style>
  .kdf {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .lrow {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lrow .cap {
    margin: 0;
  }
  .col {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-ink);
  }
  .op {
    flex: 0 0 auto;
    color: var(--sc-muted);
  }
  .reset {
    flex: 0 0 auto;
    margin-left: auto;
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
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line-strong);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    cursor: pointer;
    white-space: nowrap;
  }
  .chip input {
    margin: 0;
    width: 14px;
    height: 14px;
    accent-color: var(--sc-ink);
  }
  .chip.on {
    background: var(--sc-ink);
    border-color: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .chip.on input {
    accent-color: var(--sc-on-accent);
  }
  .chip.off {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    cursor: not-allowed;
  }
  .chip.off.on {
    color: var(--sc-ink);
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .seg button:disabled {
    cursor: not-allowed;
  }
  .seg button:disabled:not(.on) {
    color: var(--sc-faint);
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
  .errtext {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
  }
  .nf[aria-invalid='true'] {
    border-color: var(--sc-danger);
  }
  .ro {
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--sc-ink);
  }
  .more {
    color: var(--sc-muted);
  }
  .note {
    margin: 0;
  }
</style>
