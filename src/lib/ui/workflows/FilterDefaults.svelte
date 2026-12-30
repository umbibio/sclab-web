<!-- Keep / Drop's default values (the Workflows page): Keep or Drop, then the filters (column, In / Not in / Between / ≥ / ≤ /
     is NA / is not NA, values; an In that takes the missing values too says "or NA"), ANDed, as the Select tab's filters but typed: the dataset's columns are offered, a column typed that is not
     there is kept. A row stays here while it is incomplete (its error under it, once touched) and joins the slot's
     filters when it is whole. A drawn shape the workflow has, and the selection it leaves out ("not (…)"), stay as muted lines. Commits on change (a field's blur or
     Enter), one workflow edit each. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { FILTER_OPS, filtersOf, rowsOf, type FilterOp, type FilterRow } from '../../state/filterDefaults';
  import { filterLines, KD } from '../../state/keepDrop';
  import { typeOf } from '../../state/selection.svelte';
  import Icon from '../Icon.svelte';

  let {
    inst,
    values,
    error,
    readOnly,
    onparam,
  }: {
    /** the slot's id (field ids; another slot starts the rows again) */
    inst: string;
    values: Record<string, unknown>;
    /** validate()'s error for `filters` */
    error: string;
    readOnly: boolean;
    onparam: (name: string, value: unknown) => void;
  } = $props();

  interface Row extends FilterRow {
    id: number;
    touched: boolean;
  }
  let nextId = 0;
  const fresh = (r: FilterRow, touched = true): Row => ({ ...r, id: nextId++, touched });

  const key = (v: unknown) => JSON.stringify(v ?? null);
  let rows = $state<Row[]>([]);
  let seen: string | null = null;
  let seenInst: string | null = null;
  // another slot, or the filters changed from outside (Reset, undo): read them again; what this form committed is not
  $effect(() => {
    const k = key(values.filters);
    if (seenInst === null || inst !== seenInst || k !== seen) {
      seenInst = inst;
      seen = k;
      rows = rowsOf(values.filters).map((r) => fresh(r));
    }
  });

  const obs = $derived(dataset.summary?.obs ?? []);
  const colType = (c: string) => {
    const o = obs.find((x) => x.name === c);
    return o ? typeOf(o.kind) : undefined;
  };
  const made = $derived(filtersOf(rows, colType, values.filters));
  const drop = $derived(values.drop === true);
  const shape = $derived(filterLines(null, values.shape, (b) => b, values.not));
  const off = $derived(readOnly);

  function commit() {
    const { filters } = filtersOf(rows, colType, values.filters);
    if (key(filters) === key(values.filters)) return; // an incomplete row: nothing to tell the workflow yet
    seen = key(filters);
    onparam('filters', filters);
  }
  function edit(row: Row, patch: Partial<FilterRow>) {
    Object.assign(row, patch, { touched: true });
    rows = [...rows];
    commit();
  }
  function add() {
    rows = [...rows, fresh({ column: '', op: 'isin', a: '', b: '' }, false)];
  }
  function remove(row: Row) {
    rows = rows.filter((r) => r !== row);
    commit();
  }
  const isList = (op: FilterOp) => op === 'isin' || op === 'not_in';
  const isNa = (op: FilterOp) => op === 'isna' || op === 'notna';
  // the values stay when the kind of test does (In / Not in; Between / ≥ / ≤), else they would not make sense; "or NA"
  // is In's alone
  const setOp = (row: Row, op: FilterOp) => edit(row, { op, a: isList(op) === isList(row.op) && !isNa(op) ? row.a : '', b: op === 'between' ? row.b : '', na: op === 'isin' && row.na });
</script>

<div class="kd">
  <div class="col">
    <span id="wf-kd-mode-{inst}" class="lbl">Keep or drop</span>
    <div class="seg" role="radiogroup" aria-labelledby="wf-kd-mode-{inst}">
      {#each [['Keep', false], ['Drop', true]] as [label, d] (label)}
        {@const on = drop === d}
        <button type="button" data-sc="seg" role="radio" aria-checked={on} class:on disabled={off} onclick={() => !on && onparam('drop', d ? true : undefined)}>{label}</button>
      {/each}
    </div>
  </div>

  <div class="col">
    <span class="lbl">Filters</span>
    {#if rows.length > 1}<span class="muted">All filters must match</span>{/if}
    {#each rows as row, i (row.id)}
      {@const err = row.touched ? made.errors[i] : ''}
      <div class="card" class:bad={!!err} role="group" aria-label="Filter {i + 1}">
        <div class="line">
          <input
            class="field mono grow"
            data-sc="field"
            name="wf-kd-col-{inst}-{row.id}"
            list="wf-kd-cols-{inst}"
            value={row.column}
            placeholder="Column"
            aria-label="Filter {i + 1} column"
            autocomplete="off"
            disabled={off}
            onchange={(e) => edit(row, { column: e.currentTarget.value.trim() })}
          />
          <button type="button" data-sc="btn-icon" class="x" aria-label="Remove filter {i + 1}" title="Remove filter" disabled={off} onclick={() => remove(row)}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div class="line">
          <select class="field op" data-sc="field" name="wf-kd-op-{inst}-{row.id}" aria-label="Filter {i + 1} test" value={row.op} disabled={off} onchange={(e) => setOp(row, e.currentTarget.value as FilterOp)}>
            {#each FILTER_OPS as o (o.op)}<option value={o.op}>{o.label}</option>{/each}
          </select>
          {#if isNa(row.op)}
            <!-- nothing to type -->
          {:else if row.op === 'between'}
            <input class="field mono grow" data-sc="field" name="wf-kd-lo-{inst}-{row.id}" inputmode="decimal" value={row.a} placeholder="Min" aria-label="Filter {i + 1} minimum" disabled={off} onchange={(e) => edit(row, { a: e.currentTarget.value.trim() })} />
            <span class="to">to</span>
            <input class="field mono grow" data-sc="field" name="wf-kd-hi-{inst}-{row.id}" inputmode="decimal" value={row.b} placeholder="Max" aria-label="Filter {i + 1} maximum" disabled={off} onchange={(e) => edit(row, { b: e.currentTarget.value.trim() })} />
          {:else}
            <input
              class="field mono grow"
              data-sc="field"
              name="wf-kd-val-{inst}-{row.id}"
              inputmode={row.op === 'ge' || row.op === 'le' ? 'decimal' : 'text'}
              value={row.a}
              placeholder={row.op === 'isin' || row.op === 'not_in' ? 'Values, comma-separated' : 'Number'}
              aria-label="Filter {i + 1} {row.op === 'isin' || row.op === 'not_in' ? 'values' : 'number'}"
              disabled={off}
              onchange={(e) => edit(row, { a: e.currentTarget.value.trim() })}
            />
            {#if row.na}<span class="to">{KD.orNa}</span>{/if}
          {/if}
        </div>
        {#if err}<span class="errtext" role="alert">{err}</span>{/if}
      </div>
    {/each}
    {#if !rows.length}<span class="muted">No filters</span>{/if}
    {#each shape as s (s)}<span class="muted">{s}</span>{/each}
    {#if !off}
      <button type="button" class="btn btn-sm add" data-sc="btn-ghost" onclick={add}><Icon name="plus" size={14} />Add filter</button>
    {/if}
    {#if error}<span class="errtext" role="alert">{error}</span>{/if}
    <datalist id="wf-kd-cols-{inst}">
      {#each obs as o (o.name)}<option value={o.name}></option>{/each}
    </datalist>
  </div>
</div>

<style>
  .kd {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
  }
  .card.bad {
    border-color: var(--sc-danger);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .grow {
    flex: 1 1 0;
    min-width: 0;
  }
  .op {
    flex: 0 0 auto;
    width: 96px;
  }
  .to {
    color: var(--sc-muted);
  }
  .x {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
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
  .add {
    align-self: flex-start;
    gap: var(--sc-s-1);
  }
  .errtext {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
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
</style>
