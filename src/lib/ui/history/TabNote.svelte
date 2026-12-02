<!-- A History & tables tab that is not designed or built yet. -->
<script lang="ts">
  let { text }: { text: string } = $props();
</script>

<p class="note">{text}</p>

<style>
  .note {
    padding: var(--sc-s-4) var(--sc-s-3);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
</style>
