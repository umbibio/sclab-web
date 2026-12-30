<!-- A gene id's mark (specs gene-aliases.md §4): Renamed an arrow, muted; Ambiguous a split, amber ink. Right after the
     gene's text, 4 px gap, 12 px; role="img" with its name, not focusable, no tooltip of its own (it shares the gene's).
     Unknown and Same: none (the caller passes null). -->
<script lang="ts">
  import { GENE_ID_TEXT } from '../../state/geneLabels';
  import Icon from '../Icon.svelte';

  let { mark }: { mark: 'renamed' | 'ambiguous' | null | undefined } = $props();
</script>

{#if mark}
  <span class="gid {mark}" role="img" aria-label={GENE_ID_TEXT.status[mark]} data-gene-mark={mark}
    ><Icon name={mark === 'renamed' ? 'arrow-right' : 'split'} size={12} /></span
  >
{/if}

<style>
  .gid {
    display: inline-flex;
    flex: 0 0 auto;
    align-self: center;
    margin-left: var(--sc-s-1);
    vertical-align: -1px;
  }
  .renamed {
    color: var(--sc-muted);
  }
  .ambiguous {
    color: var(--sc-warn-ink);
  }
</style>
