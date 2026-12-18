<!-- A gene's short name (docs/contracts/gene-names.md §2-4): the symbol ("SAG1 · TGME49_233460" when not unique), the id
     in monospace when there's none; tooltip "SAG1 · TGME49_233460" with the description on a second line. `id`: the
     var_name. -->
<script lang="ts">
  import { geneLabels } from '../../state/geneLabels.svelte';

  /** `wasMono`: the place showed genes in monospace before (kept for symbol var_names) */
  let { id, cls = '', wasMono = false }: { id: string; cls?: string; wasMono?: boolean } = $props();
</script>

<span class={cls} class:gn-mono={wasMono ? geneLabels.keepMono(id) : geneLabels.mono(id)} title={geneLabels.tip(id)}>{geneLabels.short(id)}</span>

<style>
  .gn-mono {
    font-family: var(--sc-font-mono);
  }
</style>
