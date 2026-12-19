<!-- Gene info's dialogs (docs/contracts/gene-info.md): Make gene table (§2) and Add gene info (§3), opened through
     state/geneInfo.svelte.ts. Mounted once in App.svelte. -->
<script lang="ts">
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import AddGeneInfoDialog from './AddGeneInfoDialog.svelte';
  import MakeGeneTableDialog from './MakeGeneTableDialog.svelte';
</script>

{#if geneInfoUi.make}<MakeGeneTableDialog source={geneInfoUi.make.source} fromAttach={geneInfoUi.make.fromAttach} />{/if}
{#if geneInfoUi.add}<AddGeneInfoDialog />{/if}
