<!-- Gene info's dialog (docs/contracts/gene-info.md): Make gene table (§2), opened through state/geneInfo.svelte.ts.
     Mounted once in App.svelte. (The Add gene info dialog is gone: specs gene-aliases.md decision 2.) -->
<script lang="ts">
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import MakeGeneTableDialog from './MakeGeneTableDialog.svelte';
</script>

{#if geneInfoUi.make}<MakeGeneTableDialog source={geneInfoUi.make.source} fromAttach={geneInfoUi.make.fromAttach} />{/if}
