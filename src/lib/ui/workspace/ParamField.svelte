<!-- One step parameter (StepPanel.dc.html), from the schema plus its panel_state entry.
     Looks: normal; locked (value frozen while a step runs, text stays readable); disabled (enabled false: does not apply).
     The workflow editor's defaults form (StepPanel mode "defaults") adds a reset to the step default, the validation
     error under the field and, for a text field, the dataset's values as suggestions; a param with no control shows
     `text` (its value in words, read only).
     A switch can carry a muted `note` under it (replacing its inline help text, which moves to the `tip` tooltip) and be
     held `disabled` by the panel (Preprocess's "Keep only HVGs": "Needs an HVG method"). A select's option can be held off
     with its reason (`offOptions`: "Rebuild counts · Needs a reversible log-normalized layer"). Glossary terms in the
     label are underlined inside a panel's glossary scope (StepPanel; GlossaryText). A Choice's option a queued or running
     step will write (the step queue's `promised`: value → that step's label) joins the options with a clock and the muted
     suffix "· after PCA" (a native select's option: "◷ X_pca · after PCA"); it can be chosen like any other.
     A multi-choice group of 4 or more has "3 of 12" after its label and "All · None" at the line's right (an option in
     `offOptions` keeps its state). -->
<script lang="ts">
  import type { ParamSchema, ParamState } from '../../backend';
  import { dataset } from '../../state/dataset.svelte';
  import Icon from '../Icon.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { CHECK_ALL_FROM, CHECK_ALL_TEXT, setAll } from '../../checkAll';
  import AllNone from './AllNone.svelte';

  let {
    step,
    p,
    ps,
    value,
    locked,
    onchange,
    error = '',
    reset = null,
    suggest = [],
    note = null,
    tip = '',
    disabled = false,
    offOptions = {},
    promised = new Map(),
    text = null,
  }: {
    step: string;
    p: ParamSchema;
    ps: ParamState;
    value: unknown;
    locked: boolean;
    onchange: (v: unknown) => void;
    error?: string;
    reset?: { tip: string; run: () => void } | null;
    suggest?: string[];
    note?: string | null;
    tip?: string;
    disabled?: boolean;
    /** Choice: option value → why it is off (the option is disabled, its label says why; '' disables without a reason) */
    offOptions?: Record<string, string>;
    /** Choice: values a queued or running step will write → its label */
    promised?: Map<string, string>;
    /** shown in place of a control */
    text?: string | null;
  } = $props();

  const uid = $derived(`p-${step}-${p.name}`.replace(/\s+/g, '_'));
  const off = $derived(!ps.enabled || disabled);
  const kind = $derived(off ? 'disabled' : locked ? 'locked' : 'normal');
  const dis = $derived(off || locked);
  const help = $derived(typeof p.help === 'string' ? p.help : '');
  // a computed label comes with the panel state; the schema's is then a placeholder object
  const label = $derived(typeof ps.label === 'string' && ps.label ? ps.label : typeof p.label === 'string' ? p.label : p.name);

  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const min = $derived(num(ps.min) ?? num(p.min));
  const max = $derived(num(ps.max) ?? num(p.max));
  const step_ = $derived(num(p.step) ?? (p.type === 'Float' ? 'any' : 1));

  /** [label, value] pairs; the X option names what X holds (DatasetSummary.x_name). */
  const options = $derived.by((): [string, unknown][] => {
    const raw = (ps.options ?? (Array.isArray(p.options) ? (p.options as unknown[]) : [])) as unknown[];
    const pairs = raw.map((o): [string, unknown] => (Array.isArray(o) ? [String(o[0]), o[1]] : [String(o), o]));
    const xName = dataset.summary?.x_name;
    const out = pairs.map(([l, v]): [string, unknown] => (l === 'X' && v === null && xName ? [`X (${xName})`, v] : [l, v]));
    for (const v of promised.keys()) if (!out.some(([, x]) => x === v)) out.push([v, v]);
    return out;
  });
  const after = (v: unknown) => (typeof v === 'string' ? promised.get(v) : undefined);
  const multiple = $derived(p.type === 'Choice' && !!p.multiple);
  // a current value missing from the options is still shown (StepPanel mock appends it)
  const selOptions = $derived.by(() => {
    // null = nothing chosen (e.g. no longer offered): show the empty option, not "null"
    if (multiple || value == null || options.some(([, v]) => same(v, value))) return options;
    return [...options, [String(value), value] as [string, unknown]];
  });
  const selIndex = $derived(selOptions.findIndex(([, v]) => same(v, value)));

  function same(a: unknown, b: unknown) {
    return a === b || JSON.stringify(a) === JSON.stringify(b);
  }
  function toNum(s: string, int: boolean): number | null {
    if (s.trim() === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? (int ? Math.round(n) : n) : null;
  }
  const arr = $derived(Array.isArray(value) ? (value as unknown[]) : []);
  function toggleOpt(v: unknown, on: boolean) {
    const rest = arr.filter((x) => !same(x, v));
    onchange(on ? [...rest, v] : rest);
  }
  const offWhy = (v: unknown) => (typeof v === 'string' ? offOptions[v] : undefined);
  /** the checkbox group's options as they stand, in option order */
  const checks = $derived(multiple ? options.map(([, v]) => ({ on: arr.some((x) => same(x, v)), disabled: dis || !!offWhy(v) })) : []);
  function setAllOpts(on: boolean) {
    const next = setAll(checks, on);
    onchange(options.filter((_, i) => next[i]).map(([, v]) => v));
  }
  const range = $derived(Array.isArray(value) && value.length === 2 ? (value as [number | null, number | null]) : [null, null]);
</script>

{#if ps.visible}
  <div class="param">
    {#if p.type !== 'Bool'}
      <div class="head">
        {#if p.type === 'Choice' && multiple}
          <!-- a checkbox group isn't a labelable element: the heading names it through aria-labelledby -->
          <span id="{uid}-label" class="lbl">
            <GlossaryText text={label} />
            {#if help}<span class="help" title={help}><Icon name="info" size={14} /></span>{/if}
          </span>
          {#if checks.length >= CHECK_ALL_FROM}
            <span class="count sc-num">{CHECK_ALL_TEXT.count(checks.filter((c) => c.on).length, checks.length)}</span>
          {/if}
        {:else}
          <label for={uid} class="lbl">
            <GlossaryText text={label} />
            {#if help}<span class="help" title={help}><Icon name="info" size={14} /></span>{/if}
          </label>
        {/if}
        {#if reset}{@render resetBtn(reset)}{/if}
        {#if multiple && checks.length >= CHECK_ALL_FROM}<AllNone {label} {checks} onset={setAllOpts} />{/if}
      </div>
    {/if}

    {#if text !== null}
      <output id={uid} class="value">{text}</output>
    {:else if p.type === 'Int'}
      <input
        id={uid}
        class="field mono {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
        data-sc="field"
        type="number"
        {min}
        {max}
        step="1"
        value={value ?? ''}
        placeholder={typeof p.placeholder === 'string' ? p.placeholder : ''}
        disabled={dis}
        title={tip || undefined}
        onchange={(e) => onchange(toNum(e.currentTarget.value, true))}
      />
    {:else if p.type === 'Float'}
      {#if min !== undefined && max !== undefined}
        <div class="float">
          <div class="slider">
            <input
              id={uid}
              type="range"
              {min}
              {max}
              step={step_}
              value={num(value) ?? min}
              disabled={dis}
              oninput={(e) => onchange(Number(e.currentTarget.value))}
            />
            <span class="val mono">{value ?? ''}</span>
          </div>
          <span class="cap mono">Range {min}–{max}</span>
        </div>
      {:else}
        <input
          id={uid}
          class="field mono {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
          data-sc="field"
          type="number"
          {min}
          {max}
          step={step_}
          value={value ?? ''}
          disabled={dis}
          title={tip || undefined}
          onchange={(e) => onchange(toNum(e.currentTarget.value, false))}
        />
      {/if}
    {:else if p.type === 'Bool'}
      <div class="head">
        <label class="bool {kind}" title={tip || undefined}>
          <input type="checkbox" id={uid} name={uid} checked={!!value} disabled={dis} onchange={(e) => onchange(e.currentTarget.checked)} />
          <span><GlossaryText text={label} /></span>
          {#if help && note === null}<span class="cap">{help}</span>{/if}
        </label>
        {#if reset}{@render resetBtn(reset)}{/if}
      </div>
      {#if note}<span class="cap note">{note}</span>{/if}
    {:else if p.type === 'Text'}
      <input
        id={uid}
        class="field {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
        data-sc="field"
        type="text"
        value={value ?? ''}
        placeholder={typeof p.placeholder === 'string' ? p.placeholder : ''}
        list={suggest.length ? `${uid}-list` : undefined}
        disabled={dis}
        onchange={(e) => onchange(e.currentTarget.value)}
      />
      {#if suggest.length}
        <datalist id="{uid}-list">
          {#each suggest as o, k (k)}<option value={o}></option>{/each}
        </datalist>
      {/if}
    {:else if p.type === 'Choice' && multiple}
      <div class="chips" id={uid} role="group" aria-labelledby="{uid}-label">
        {#each options as [l, v] (l)}
          {@const on = arr.some((x) => same(x, v))}
          {@const by = after(v)}
          {@const why = offWhy(v)}
          <label data-sc="chip" class="chip {why ? 'disabled' : kind}" class:on data-promised={by ? '' : undefined} title={why}>
            <input type="checkbox" name={uid} value={l} checked={on} disabled={dis || !!why} onchange={(e) => toggleOpt(v, e.currentTarget.checked)} />
            {#if by}<Icon name="clock" size={12} />{/if}
            {l}
            {#if by}<span class="after">{QUEUE_TEXT.promised(by)}</span>{/if}
          </label>
        {/each}
      </div>
    {:else if p.type === 'Choice'}
      <select
        id={uid}
        class="field {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
        data-sc="field"
        value={selIndex}
        disabled={dis}
        onchange={(e) => onchange(selOptions[Number(e.currentTarget.value)]?.[1])}
      >
        {#if selIndex < 0}<option value={-1} disabled></option>{/if}
        {#each selOptions as [l, v], i (i)}
          {@const why = typeof v === 'string' ? offOptions[v] : undefined}
          {@const by = after(v)}
          <!-- an empty reason: off without one (a gene tag with no genes, its label already says 0) -->
          <option value={i} disabled={why !== undefined} data-promised={by ? '' : undefined}>{why ? `${l} · ${why}` : by ? `\u25F7 ${l} ${QUEUE_TEXT.promised(by)}` : l}</option>
        {/each}
      </select>
    {:else if p.type === 'IntRange'}
      <div class="range">
        <input
          id={uid}
          class="field mono {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
          data-sc="field"
          type="number"
          aria-label="{label} from"
          {min}
          {max}
          value={range[0] ?? ''}
          disabled={dis}
          onchange={(e) => onchange([toNum(e.currentTarget.value, true), range[1]])}
        />
        <span class="cap">to</span>
        <input
          id="{uid}-to"
          class="field mono {kind}" class:bad={!!error} aria-invalid={error ? true : undefined}
          data-sc="field"
          type="number"
          aria-label="{label} to"
          {min}
          {max}
          value={range[1] ?? ''}
          disabled={dis}
          onchange={(e) => onchange([range[0], toNum(e.currentTarget.value, true)])}
        />
        {#if max !== undefined}<span class="cap">of {max}</span>{/if}
      </div>
    {/if}
    {#if error}<span class="err" role="alert">{error}</span>{/if}
  </div>
{/if}

{#snippet resetBtn(r: { tip: string; run: () => void })}
  <button type="button" class="reset" data-sc="btn-icon" aria-label="Reset {label}" title={r.tip} onclick={r.run}>
    <Icon name="rotate-ccw" size={14} />
  </button>
{/snippet}

<style>
  .after {
    color: var(--sc-muted);
  }
  .value {
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .reset {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .reset:hover {
    background: var(--sc-surface-sunk);
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-danger-ink);
  }
  .field.bad {
    border-color: var(--sc-danger);
  }
  .lbl {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .count {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .help {
    display: inline-flex;
    color: var(--sc-muted);
  }
  .field.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
  .field.disabled {
    background: var(--sc-surface-sunk);
    border-color: var(--sc-line);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .float {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .slider {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .slider input {
    flex: 1 1 auto;
    accent-color: var(--sc-ink);
  }
  .val {
    font-size: var(--sc-fs-sm);
    min-width: 36px;
    text-align: right;
  }
  .note {
    padding-left: calc(16px + var(--sc-s-2));
  }
  .bool {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .bool.disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .bool.locked {
    cursor: not-allowed;
  }
  .bool input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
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
  .chip.normal.on {
    background: var(--sc-ink);
    border-color: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .chip.normal.on input {
    accent-color: var(--sc-on-accent);
  }
  .chip.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    cursor: not-allowed;
  }
  .chip.locked.on {
    font-weight: var(--sc-fw-semibold);
  }
  .chip.disabled {
    background: var(--sc-surface-sunk);
    border-color: var(--sc-line);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .range {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .range input {
    width: 64px;
  }
</style>
