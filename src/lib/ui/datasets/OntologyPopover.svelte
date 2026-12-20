<!-- The edit popover of a dataset info field (docs/contracts/dataset-info.md §4): the label, and for an ontology term under
     it "Ontology ID" (muted, placeholder "e.g. UBERON:0002048"; amber "Doesn't look like an ontology ID" when
     malformed; room kept for a lookup button). A field with allowed values (Tissue type, Suspension type) is a select.
     Enter / Tab commit and move (Shift back), Escape cancels, leaving it commits. State: state/datasetInfo.svelte.ts. -->
<script lang="ts">
  import { INFO_TEXT as T } from '../../datasetInfo';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { glossaryEntry } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';

  let { label, values = [], placeholder = T.ontologyPlaceholder }: { label: string; values?: string[]; placeholder?: string } = $props();
  const p = $derived(dsInfo.pop);
  let first = $state<HTMLInputElement | HTMLSelectElement | null>(null);
  $effect(() => first?.focus());

  async function key(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (p?.row == null) {
        if (e.key === 'Escape') dsInfo.cancelPop();
        else await dsInfo.commitPop();
      } else await dsInfo.key(e.key, { shift: e.shiftKey });
    }
  }
  function out(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (to && (e.currentTarget as HTMLElement).contains(to)) return;
    void dsInfo.commitPop();
  }
</script>

{#if p}
  <div class="pop" role="dialog" aria-label={label} data-info-pop onfocusout={out}>
    {#if values.length}
      <select bind:this={first} class="field" data-sc="field" name="info-pop-value" aria-label={label} value={p.label} onchange={(e) => dsInfo.setPop('label', e.currentTarget.value)} onkeydown={key}>
        <option value=""></option>
        {#each values as v (v)}<option value={v}>{v}</option>{/each}
      </select>
    {:else}
      <input bind:this={first} class="field" data-sc="field" name="info-pop-label" aria-label={label} spellcheck="false" value={p.label} oninput={(e) => dsInfo.setPop('label', e.currentTarget.value)} onkeydown={key} />
    {/if}
    {#if p.term}
      <label class="idl">
        <span class="muted" use:glossaryHover={glossaryEntry('ontology ID')}>{T.ontologyId}</span>
        <span class="idrow">
          <input class="field mono" data-sc="field" name="info-pop-id" spellcheck="false" {placeholder} value={p.id} aria-invalid={dsInfo.popBad} oninput={(e) => dsInfo.setPop('id', e.currentTarget.value)} onkeydown={key} />
          <!-- room for a lookup button (later) -->
          <span class="lookup" aria-hidden="true"></span>
        </span>
      </label>
      {#if dsInfo.popBad}<span class="amber" role="status" data-info-bad-id>{T.badOntology}</span>{/if}
    {/if}
  </div>
{/if}

<style>
  .pop {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: 30;
    width: 260px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    font-size: var(--sc-fs-sm);
    white-space: normal;
    text-align: left;
  }
  .field {
    width: 100%;
    box-sizing: border-box;
  }
  .idl {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .idrow {
    display: flex;
    gap: 4px;
  }
  .lookup {
    flex: 0 0 24px;
  }
  .muted {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .amber {
    color: var(--sc-warn-ink);
    font-size: 12px;
  }
</style>
