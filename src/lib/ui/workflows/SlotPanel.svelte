<!-- Slot panel (WorkflowEditor.dc.html): the selected slot's label, condition (When), default values (SlotDefaults) and
     plot defaults ("Plot after this step", collapsed). Slot problems show as notes; label and value errors under their
     field. -->
<script lang="ts">
  import { editor } from '../../state/editor.svelte';
  import Icon from '../Icon.svelte';
  import SlotDefaults from './SlotDefaults.svelte';

  let { i }: { i: number } = $props();

  const WHEN: [string, string][] = [
    ['', 'Always'],
    ['has_batches', 'Has batches'],
    ['has_counts', 'Has counts'],
  ];
  const PLOT_KEYS: [string, string][] = [
    ['data_key', 'Data key'],
    ['color', 'Color'],
  ];

  let plotOpen = $state(false);

  const slot = $derived(editor.draft!.steps[i]);
  const st = $derived(editor.stepOf(slot.step));
  const ro = $derived(editor.readOnly);
  const off = $derived(ro || editor.locked);
  const mine = $derived(editor.issues.filter((q) => q.slot === i));
  const labelErr = $derived(mine.find((q) => q.level === 'error' && q.field === 'label')?.message ?? '');
  // a value error shows under its field; one for a param the form doesn't show stays a note
  const shownParams = $derived(new Set((st?.params ?? []).map((p) => p.name)));
  const fieldErr = (q: { level: string; field: string }) => q.level === 'error' && q.field.startsWith('defaults.') && shownParams.has(q.field.slice(9));
  const valueErrs = $derived(Object.fromEntries(mine.filter(fieldErr).map((q) => [q.field.slice(9), q.message])));
  const notes = $derived(mine.filter((q) => !(q.level === 'error' && q.field === 'label') && !fieldErr(q)));
  const plot = $derived((slot.plot ?? {}) as Record<string, unknown>);
  const plotSummary = $derived(
    Object.keys(plot).length
      ? Object.entries(plot)
          .map(([k, v]) => `${k} ${v}`)
          .join(' · ')
      : 'not set',
  );
  const title = $derived(`${i + 1}. ${editor.slotLabel(i)}`);
</script>

<div class="panel" role="group" aria-label="Step {i + 1}, {editor.slotLabel(i)}">
  <div class="top">
    <h3 title={title}>{title}</h3>
    <span class="stepname">{slot.step}{slot.id && slot.id !== slot.step ? ` · id ${slot.id}` : ''}</span>
    <span class="grow" aria-hidden="true"></span>
    {#if !ro}
      <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={editor.locked} onclick={() => editor.duplicate(i)}>
        <Icon name="copy" size={14} />Duplicate
      </button>
      <button type="button" class="btn btn-sm" data-sc="btn-ghost" disabled={editor.locked} onclick={() => editor.remove(i)}>
        <Icon name="trash-2" size={14} />Remove
      </button>
    {/if}
  </div>

  {#each notes as q, k (k)}
    <p class="note" class:err={q.level === 'error'} role={q.level === 'error' ? 'alert' : 'status'}>
      <Icon name={q.level === 'error' ? 'circle-x' : 'triangle-alert'} size={16} />
      <span>{q.message}</span>
    </p>
  {/each}

  <div class="col">
    <label for="wf-slot-label" class="lbl">Label</label>
    <input
      id="wf-slot-label"
      class="field"
      class:bad={!!labelErr}
      data-sc="field"
      value={slot.label ?? ''}
      placeholder={editor.stepLabel(slot.step)}
      disabled={off}
      onchange={(e) => editor.setSlot(i, { label: e.currentTarget.value.trim() || null })}
    />
    {#if labelErr}<span class="errtext" role="alert">{labelErr}</span>{/if}
  </div>

  <div class="col">
    <span id="wf-slot-when" class="lbl">When</span>
    <div class="seg" role="radiogroup" aria-labelledby="wf-slot-when">
      {#each WHEN as [v, label] (v)}
        {@const on = (slot.when ?? '') === v}
        <button
          type="button"
          data-sc="seg"
          role="radio"
          aria-checked={on}
          class:on
          disabled={off}
          onclick={() => !on && editor.setSlot(i, { when: v || null })}>{label}</button
        >
      {/each}
    </div>
  </div>

  <div class="block">
    <h4>Default values</h4>
    {#if st}
      <SlotDefaults
        step={st}
        inst={slot.id ?? slot.step}
        values={slot.defaults ?? {}}
        errors={valueErrs}
        readOnly={off}
        onparam={(name, v) => editor.setDefault(i, name, v)}
      />
    {:else}
      <p class="muted">Parameters unknown · step not installed</p>
    {/if}
  </div>

  <div class="block plot">
    <button
      type="button"
      class="btn plot-toggle"
      data-sc="btn-ghost"
      aria-expanded={plotOpen}
      aria-controls="wf-slot-plot"
      onclick={() => (plotOpen = !plotOpen)}
    >
      <span class="chev" class:open={plotOpen}><Icon name="chevron-right" size={16} /></span>
      Plot after this step
      <span class="sum">{plotSummary}</span>
    </button>
    {#if plotOpen}
      <div id="wf-slot-plot" class="grid">
        {#each PLOT_KEYS as [k, label] (k)}
          <div class="col">
            <label for="wf-plot-{k}" class="lbl">{label}</label>
            <input
              id="wf-plot-{k}"
              class="field mono"
              data-sc="field"
              value={plot[k] == null ? '' : String(plot[k])}
              placeholder="Not set"
              disabled={off}
              onchange={(e) => editor.setPlot(i, k, e.currentTarget.value)}
            />
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    max-width: 560px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  h3 {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .stepname {
    flex: 0 0 auto;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
  }
  .btn-sm {
    gap: var(--sc-s-1);
  }
  .note {
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .note :global(svg) {
    flex: 0 0 auto;
    margin-top: 1px;
    color: var(--sc-warn);
  }
  .note.err {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .note.err :global(svg) {
    color: var(--sc-danger);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .field.bad {
    border-color: var(--sc-danger);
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
  .block {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding-top: var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .block.plot {
    padding-top: var(--sc-s-3);
  }
  h4 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
  }
  .plot-toggle {
    align-self: flex-start;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-2) 0 var(--sc-s-1);
    margin-left: calc(-1 * var(--sc-s-1));
    font-weight: var(--sc-fw-semibold);
    background: transparent;
  }
  .chev {
    display: inline-flex;
    transition: transform 120ms;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .chev {
      transition: none;
    }
  }
  .sum {
    margin-left: var(--sc-s-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sc-s-3);
  }
</style>
