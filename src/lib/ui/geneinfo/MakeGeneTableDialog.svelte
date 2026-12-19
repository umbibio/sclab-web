<!-- Make gene table (docs/contracts/gene-info.md §2): stub, built by the Make gene table track. -->
<script lang="ts">
  import type { MakeSource } from '../../state/geneInfo.svelte';

  let { source, fromAttach }: { source: MakeSource | null; fromAttach: boolean } = $props();
  void source;
  void fromAttach;
</script>
