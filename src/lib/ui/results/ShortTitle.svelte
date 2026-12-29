<!-- A result's counted title (enrichmentNames shortTitle), "Enrichment · GO BP + 2 more", where a tab or a heading is
     narrow: only the collection's name is cut, so what follows it is always read. The caller's tooltip says it all. -->
<script lang="ts">
  import type { ShortName } from '../../enrichmentNames';

  let { parts }: { parts: ShortName } = $props();
</script>

<span class="short"><span class="lead">{parts.lead}</span><span class="first">{parts.name}</span><span class="tail">{parts.tail}</span></span>

<style>
  .short {
    display: inline-flex;
    min-width: 0;
    max-width: 100%;
    white-space: pre;
  }
  .lead,
  .tail {
    flex: 0 0 auto;
  }
  .first {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
