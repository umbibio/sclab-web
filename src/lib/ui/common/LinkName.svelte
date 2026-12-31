<!-- The name lines of "Open this dataset?" (the app's and the viewer's; docs/contracts/url-args.md, The dialog). The
     link's title, plain text on one line, cut by CSS; under it the file name and its host, which a title can't stand in
     for: the host is never cut, a long name is cut in its middle. -->
<script lang="ts">
  /** characters a long name keeps at its end (the extension and what tells files apart), and its least width */
  const END = 10;
  const LEAST = 16;
  let { title, name, host }: { title?: string | null; name: string; host: string } = $props();
  const chars = $derived([...name]);
  const cut = $derived(chars.length > LEAST ? chars.length - END : chars.length);
</script>

{#if title}<span class="title" data-link-title {title}>{title}</span>{/if}
<span class="file" class:under={!!title} data-link-file>
  <span class="name" data-link-name title={name} style="min-width: {Math.min(chars.length, LEAST)}ch"
    ><span class="start">{chars.slice(0, cut).join('')}</span><span class="end">{chars.slice(cut).join('')}</span></span
  ><span class="host" data-link-host>{` · ${host}`}</span>
</span>

<style>
  .title {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .file {
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-weight: var(--sc-fw-medium);
  }
  .under {
    color: var(--sc-muted);
    font-weight: inherit;
  }
  /* the name takes what the host leaves (up to its own width); a host too long for that goes to the next line, whole */
  .name {
    display: flex;
    flex: 1 1 0;
    max-width: max-content;
    overflow: hidden;
    white-space: pre;
  }
  .start {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .end {
    flex: none;
  }
  .host {
    flex: none;
    max-width: 100%;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
