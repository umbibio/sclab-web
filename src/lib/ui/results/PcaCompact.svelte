<!-- PCA's view in the inspector's Results tab (docs/contracts/pca-tools.md): PcaView in one column, with the way to its
     plot tab. -->
<script lang="ts">
  import { PCA_TEXT } from '../../pcs';
  import { openPca } from '../../state/pcaView.svelte';
  import Icon from '../Icon.svelte';
  import PcaView from './PcaView.svelte';
</script>

<div class="bar">
  <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Expand {PCA_TEXT.tab}" title="Expand" onclick={openPca}><Icon name="maximize-2" size={16} /></button>
</div>
<PcaView compact />

<style>
  .bar {
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    padding: var(--sc-s-1) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
</style>
