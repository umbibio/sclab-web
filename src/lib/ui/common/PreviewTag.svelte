<!-- The "Preview" tag (docs/contracts/url-args-viewer-ui.md §2): a small outline tag placed wherever a preview feature
     shows (a panel header, History rows, picker entries), right after that thing's name; its tooltip says what it means.
     The feature itself is switched in Settings › Preview features (state/preview.svelte.ts). -->
<script lang="ts">
  import { PREVIEW_TEXT as T } from '../../state/preview.svelte';
</script>

<span class="pvtag" data-preview-tag title={T.tip}>{T.tag}</span>

<style>
  .pvtag {
    display: inline-block;
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-sm);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    white-space: nowrap;
    vertical-align: middle;
    cursor: default;
  }
</style>
