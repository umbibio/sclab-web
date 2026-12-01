<!-- Local file tab (Picker.dc.html): drop zone or the chosen file, and where the file goes. -->
<script lang="ts">
  import { fmtSize } from '../../state/clock.svelte';
  import { FMT_LONG, formatOf, picker } from '../../state/picker.svelte';
  import Icon from '../Icon.svelte';

  let input: HTMLInputElement;
  let over = $state(false);

  const fmt = $derived(picker.file ? formatOf(picker.file.name) : '');

  function take(files: FileList | null | undefined) {
    const f = files?.[0];
    if (f) picker.setFile(f);
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    over = false;
    take(e.dataTransfer?.files);
  }
</script>

<input bind:this={input} class="visually-hidden" type="file" accept=".h5ad,.h5" tabindex="-1" onchange={(e) => take(e.currentTarget.files)} />

{#if !picker.file}
  <div
    class="drop"
    class:over
    role="region"
    aria-label="Drop zone"
    ondragover={(e) => {
      e.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={onDrop}
  >
    <Icon name="upload" size={24} style="color:var(--sc-muted)" />
    <strong>Drop an .h5ad or .h5 file here</strong>
    <span class="or">or</span>
    <button type="button" class="btn" data-sc="btn-primary" onclick={() => input.click()}>Choose a file</button>
  </div>
{:else}
  <div class="file">
    <Icon name="file-text" size={20} style="color:var(--sc-muted)" />
    <div class="meta">
      <strong class="mono">{picker.file.name}</strong>
      <span class="cap">{fmtSize(picker.file.size)}{fmt ? `, ${FMT_LONG[fmt]}` : ''}</span>
    </div>
    <button type="button" class="btn btn-sm" data-sc="btn-quiet" onclick={() => picker.setFile(null)}>Remove</button>
  </div>
  {#if !fmt}
    <p class="notice danger">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span>Unsupported file type. Use .h5ad or .h5.</span>
    </p>
  {/if}
{/if}

<p class="notice">
  <Icon name="info" size={16} style="color:var(--sc-muted);margin-top:2px" />
  <span>Loaded into browser memory (counts against the 4 GB limit). Not uploaded.</span>
</p>

<style>
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    min-height: 180px;
    padding: var(--sc-s-6) var(--sc-s-4);
    text-align: center;
    border: 1px dashed var(--sc-field);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface-2);
  }
  .drop.over {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
  }
  .drop strong {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .or {
    color: var(--sc-muted);
  }
  .file {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .meta {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .meta strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .notice {
    line-height: var(--sc-lh-body);
  }
</style>
