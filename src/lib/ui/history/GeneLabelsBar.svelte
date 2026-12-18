<!-- The Genes table's label columns (docs/contracts/gene-names.md §5): "Names from: symbol ▾ · Descriptions from:
     description ▾", each a var text column or "None (use IDs)". Kept in the dataset (uns), display only: no History
     entry. Shown when the var has text columns; not in the viewer (it writes the dataset). -->
<script lang="ts">
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';

  const NONE = '';
  const cols = $derived(geneLabels.stats.map((c) => c.name));
  let saving = $state(false);

  async function set(which: 'names' | 'descs', v: string) {
    const c = { names: geneLabels.cols.names, descs: geneLabels.cols.descs, [which]: v === NONE ? null : v };
    saving = true;
    try {
      await geneLabels.choose(c);
    } catch (e) {
      toasts.push('error', `Can't change gene labels · ${toErrorInfo(e).message}`);
    } finally {
      saving = false;
    }
  }
</script>

{#if cols.length}
  <div class="glb" role="group" aria-label="Gene labels">
    <label class="it"
      >Names from:
      <select name="gene-names-from" class="field sel" data-sc="field" value={geneLabels.cols.names ?? NONE} disabled={saving || steps.busy} onchange={(e) => set('names', e.currentTarget.value)}>
        <option value={NONE}>None (use IDs)</option>
        {#each cols as c (c)}<option value={c}>{c}</option>{/each}
      </select></label
    >
    <span class="dot" aria-hidden="true">·</span>
    <label class="it"
      >Descriptions from:
      <select name="gene-descs-from" class="field sel" data-sc="field" value={geneLabels.cols.descs ?? NONE} disabled={saving || steps.busy} onchange={(e) => set('descs', e.currentTarget.value)}>
        <option value={NONE}>None (use IDs)</option>
        {#each cols as c (c)}<option value={c}>{c}</option>{/each}
      </select></label
    >
  </div>
{/if}

<style>
  .glb {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .it {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sel {
    height: var(--sc-h-sm, 28px);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .dot {
    color: var(--sc-muted);
  }
</style>
