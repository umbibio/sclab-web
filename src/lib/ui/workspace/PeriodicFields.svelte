<!-- Periodic genes' fields (time-and-pca-steps §A; StepPanel renders them instead of the generic ones): Time (the
     periodic time columns), Bins with the live line under it (cells in the smallest bin, or the bins under 30 cells),
     Adjusted p below; More options: Harmonics, Layer. Field errors amber under the field; the value typed goes to the
     step, which blocks Run ("Check Bins"). -->
<script lang="ts">
  import type { PanelState } from '../../backend';
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import { EN_TEXT, probErr } from '../../geneSetSteps';
  import { moreLabel } from '../../state/preprocessPanel';
  import { binsError, harmonicsError, PE_TEXT, typed } from '../../periodic';
  import Icon from '../Icon.svelte';
  import TimeField from '../common/TimeField.svelte';

  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  const val = (k: string) => (k in values ? values[k] : panel.params[k]?.value);
  const times = $derived((dataset.summary?.times ?? []).filter((t) => t.periodic));
  /** what was typed, while it isn't the step's value (a number typed as "10." stays as typed) */
  let text = $state<Record<string, string>>({});
  const shown = (k: string) => {
    const v = val(k);
    const t = text[k];
    return t !== undefined && typed(t) === v ? t : v == null ? '' : String(v);
  };
  function set(k: string, raw: string) {
    text[k] = raw;
    steps.setValue(key, k, typed(raw));
  }

  const binsErr = $derived(binsError(val('n')));
  const alphaErr = $derived(probErr(String(val('alpha') ?? '')));
  const harmonicsErr = $derived(harmonicsError(val('n_harmonics'), val('n')));
  const bins = $derived(panel.periodic ?? null);
  const layers = $derived((panel.params.layer?.options ?? []) as [string, unknown][]);
  const layer = $derived(val('layer'));
  /** the Raw counts layer: the default Layer */
  const countsLayer = $derived(Object.entries(dataset.summary?.expression?.roles ?? {}).find(([, r]) => r === 'counts')?.[0] ?? 'counts');
  const moreSet = $derived((val('n_harmonics') === 1 ? 0 : 1) + (layer == null || layer === countsLayer ? 0 : 1));
  let more = $state(false);
</script>

{#snippet numf(k: 'n' | 'alpha' | 'n_harmonics', label: string, err: string, mode: 'numeric' | 'decimal')}
  <label class="lbl" for="p-{key}-{k}">{label}</label>
  <input
    id="p-{key}-{k}"
    name="p-{key}-{k}"
    class="field num"
    class:bad={!!err}
    data-sc="field"
    type="text"
    inputmode={mode}
    aria-invalid={!!err}
    value={shown(k)}
    disabled={locked}
    oninput={(e) => set(k, e.currentTarget.value)}
  />
  {#if err}<span class="err" role="alert">{err}</span>{/if}
{/snippet}

<div class="pe">
  <TimeField id="p-{key}-time" {times} value={val('time_key')} disabled={locked} none={PE_TEXT.noTime} onchange={(c) => steps.setValue(key, 'time_key', c)} />
  <div class="fld">
    {@render numf('n', PE_TEXT.bins, binsErr, 'numeric')}
    {#if bins && !binsErr}
      {#if bins.under}
        <span class="hint warn" data-bins="under">{PE_TEXT.binsUnder(bins.under, bins.bins)}</span>
      {:else}
        <span class="hint" data-bins="ok">{PE_TEXT.binsHint(bins.bins, bins.smallest)}</span>
      {/if}
    {/if}
  </div>
  <div class="fld">{@render numf('alpha', EN_TEXT.padj, alphaErr, 'decimal')}</div>
  <div class="more">
    <button type="button" class="btn btn-sm morebtn" data-sc="btn-ghost" aria-expanded={more} onclick={() => (more = !more)}>
      <Icon name={more ? 'chevron-down' : 'chevron-right'} size={14} />
      {moreLabel(moreSet)}
    </button>
    {#if more}
      <div class="fld">
        {@render numf('n_harmonics', PE_TEXT.harmonics, harmonicsErr, 'numeric')}
        {#if !harmonicsErr && Number(val('n_harmonics')) > 1}<span class="hint">{PE_TEXT.firstHarmonic}</span>{/if}
      </div>
      <div class="fld">
        <label class="lbl" for="p-{key}-layer">{PE_TEXT.layer}</label>
        <select
          id="p-{key}-layer"
          name="p-{key}-layer"
          class="field"
          data-sc="field"
          value={typeof layer === 'string' ? layer : ''}
          disabled={locked}
          onchange={(e) => steps.setValue(key, 'layer', e.currentTarget.value)}
        >
          {#if typeof layer !== 'string'}<option value="" disabled></option>{/if}
          {#each layers as [l, v] (l)}<option value={v as string}>{l}</option>{/each}
        </select>
      </div>
    {/if}
  </div>
</div>

<style>
  .pe {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lbl {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .num {
    width: var(--sc-w-col-md);
  }
  .bad {
    border-color: var(--sc-warn);
  }
  .err {
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .hint {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .hint.warn {
    color: var(--sc-warn-ink);
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .morebtn {
    align-self: flex-start;
    margin-left: calc(-1 * var(--sc-s-2));
    gap: var(--sc-s-1);
  }
</style>
